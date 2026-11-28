import {randomUUID,createHash} from 'node:crypto';
import {mkdir, readFile, unlink,writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {resolveHdc} from '../list-connected-devices.mjs';
import {runDeviceCommand} from './device-command.mjs';
import {validateAndRepairPng} from './png-integrity.mjs';

async function validImage(path) {
  try {const checked=validateAndRepairPng(await readFile(path)); return !checked.repaired;}
  catch {return false;}
}

export async function captureDeviceScreenshot({device, path, cwd, runCli, env=process.env,
  allowHdc=true, hdcRunner=runDeviceCommand, resolveExecutable=resolveHdc}) {
  if (!/^[\w.:-]+$/.test(device)) throw new Error('截图设备序列号无效');
  await mkdir(dirname(path),{recursive:true});
  await unlink(path).catch(error=>{if(error.code!=='ENOENT') throw error;});
  const attempts=[];
  const primary=await runCli(['ui','screenshot','--device',device,'--path',path],cwd);
  attempts.push(primary);
  if (primary.exitCode===0 && await validImage(path))
    return {...primary, transport:'devecocli', attempts};
  if (primary.exitCode===0) attempts.push({command:'validate screenshot PNG',exitCode:1,
    stderr:'截图缺失或 PNG 完整性校验失败。'});
  await unlink(path).catch(error=>{if(error.code!=='ENOENT') throw error;});
  if (!allowHdc) return {...primary,exitCode:1,attempts};
  const remote=`/data/local/tmp/harmony-shot-${randomUUID()}.png`;
  let hdc;
  const run=async (args,encoded=false)=>{
    const result=await hdcRunner(hdc,['-t',device,...args],{cwd,env,timeoutMs:15000});
    const record=encoded ? {...result,
      stdout:`Base64 transfer: ${Buffer.byteLength(result.stdout || '')} bytes; sha256=${createHash('sha256').update(result.stdout || '').digest('hex')}`,
      outputEvents:result.outputEvents?.map(event=>event.stream==='stdout' ? {...event,text:'[Base64 screenshot payload; see decoded PNG hash]'} : event)} : result;
    attempts.push(record); return result;
  };
  let success=false;
  try {
    hdc=await resolveExecutable(env);
    const created=await run(['shell','snapshot_display','-f',remote,'-t','png']);
    if (created.exitCode===0) {
      const received=await run(['file','recv',remote,path]);
      success=received.exitCode===0 && await validImage(path);
      if (!success) {
        // A functioning shell does not imply a functioning HDC file channel.
        const encoded=await run(['shell','base64',remote],true);
        const content=(encoded.stdout || '').replace(/\s/g,'');
        if (encoded.exitCode===0 && content && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(content)) {
          await writeFile(path,Buffer.from(content,'base64'));
          success=await validImage(path);
        }
      }
      if (!success) attempts.push({command:'validate HDC screenshot PNG',exitCode:1,
        stderr:'截图回传失败或 PNG 完整性校验未通过。'});
    }
  } catch(error) {
    attempts.push({command:'HDC screenshot',exitCode:1,stderr:error.message});
  } finally {
    // Only remove this invocation's uniquely named temporary file.
    if (hdc) await run(['shell','rm','-f',remote]).catch(error=>{
      attempts.push({command:'HDC screenshot cleanup',exitCode:1,stderr:error.message});
    });
  }
  if (!success) await unlink(path).catch(error=>{if(error.code!=='ENOENT') throw error;});
  const last=attempts.findLast(item=>item.command?.includes('base64') || item.command?.includes('file recv')) || primary;
  return {...last,exitCode:success?0:1,transport:'hdc',attempts};
}
