import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {captureDeviceScreenshot} from '../engine/scripts/lib/device-screenshot.mjs';
import {png} from './png-fixture.mjs';
async function fixture(t){const dir=await mkdtemp(join(tmpdir(),'hdc-shot-'));t.after(()=>rm(dir,{recursive:true,force:true}));return join(dir,'screen.png');}
const failed=async()=>({exitCode:null,timedOut:true,stdout:'',stderr:'',command:'devecocli ui screenshot'});
test('CLI截图超时后用同一SDK的HDC采集，保留原失败并清理唯一临时文件',async t=>{
  const path=await fixture(t),calls=[];
  const result=await captureDeviceScreenshot({device:'127.0.0.1:5555',path,runCli:failed,
    resolveExecutable:async()=>'/sdk/hdc',hdcRunner:async(exe,args,options)=>{
      assert.equal(exe,'/sdk/hdc');assert.equal(options.timeoutMs,15000);calls.push(args);
      if(args[2]==='file')await writeFile(path,png());
      return {exitCode:0,command:[exe,...args].join(' ')};
    }});
  assert.equal(result.exitCode,0);assert.equal(result.transport,'hdc');assert.equal(result.attempts[0].timedOut,true);
  assert.deepEqual(await readFile(path),png());assert.equal(calls.length,3);
  const remote=calls[0][5];assert.match(remote,/^\/data\/local\/tmp\/harmony-shot-[\w-]+\.png$/);
  assert.deepEqual(calls[2],['-t','127.0.0.1:5555','shell','rm','-f',remote]);
});
test('旧图不能冒充成功；假成功或损坏PNG会失败且不保留文件',async t=>{
  const path=await fixture(t);await writeFile(path,png());
  let called=false;
  const result=await captureDeviceScreenshot({device:'emu',path,allowHdc:false,runCli:async()=>{
    called=true;await assert.rejects(readFile(path),{code:'ENOENT'});return {exitCode:0};
  }});
  assert.equal(called,true);assert.equal(result.exitCode,1);await assert.rejects(readFile(path),{code:'ENOENT'});
});
test('CLI完整PNG成功后不执行HDC，不触碰其他设备',async t=>{
  const path=await fixture(t);
  const result=await captureDeviceScreenshot({device:'emu',path,runCli:async()=>{await writeFile(path,png());return {exitCode:0};},
    resolveExecutable:async()=>{throw new Error('must not call HDC');}});
  assert.equal(result.transport,'devecocli');assert.equal(result.attempts.length,1);
});
test('HDC回传无效图片时失败，清理仍执行',async t=>{
  const path=await fixture(t);let cleaned=false;
  const result=await captureDeviceScreenshot({device:'emu',path,runCli:failed,resolveExecutable:async()=>'/sdk/hdc',
    hdcRunner:async(exe,args)=>{
      if(args[2]==='file')await writeFile(path,'not PNG');
      if(args[3]==='rm')cleaned=true;
      return {exitCode:0,command:[exe,...args].join(' ')};
    }});
  assert.equal(result.exitCode,1);assert.equal(cleaned,true);await assert.rejects(readFile(path),{code:'ENOENT'});
});

test('文件通道挂起后通过Shell Base64回传，原超时保留，日志不嵌入图片载荷',async t=>{
 const path=await fixture(t);
 const result=await captureDeviceScreenshot({device:'emu',path,runCli:failed,resolveExecutable:async()=>'/sdk/hdc',
  hdcRunner:async(exe,args)=>args[2]==='file' ? {command:[exe,...args].join(' '),exitCode:null,timedOut:true} :
   {command:[exe,...args].join(' '),exitCode:0,stdout:args[3]==='base64' ? png().toString('base64') : ''}});
 assert.equal(result.exitCode,0);assert.deepEqual(await readFile(path),png());
 assert.equal(result.attempts[2].timedOut,true);
 const encoded=result.attempts.find(item=>item.command.includes('shell base64'));
 assert.match(encoded.stdout,/sha256=/);assert.ok(!encoded.stdout.includes(png().toString('base64')));
});
