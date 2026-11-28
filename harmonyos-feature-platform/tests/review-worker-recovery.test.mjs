import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {runReviewWorkerWithRecovery} from '../lib/review-worker-recovery.mjs';
const message="the message at position 23 with role 'assistant' must not be empty";
async function setup(t){const directory=await mkdtemp(path.join(tmpdir(),'review-session-'));t.after(()=>rm(directory,{recursive:true,force:true}));return {directory,shouldStop:()=>false,log:async()=>{},sessionId:()=> 'old-session'};}
test('恢复备份原始文件及原因，新会话不能沿用旧completed',async t=>{
 const f=await setup(t);let calls=0;
 const records='{"kind":"findings","value":{"id":"saved"}}';
 await writeFile(path.join(f.directory,'records.jsonl'),records);await writeFile(path.join(f.directory,'result.json'),'old completed');
 const result=await runReviewWorkerWithRecovery({...f,run:async options=>{
  if(++calls===1)throw new Error(message);
  assert.match(options.databaseName,/^opencode-recovery-.*\.db$/);
  assert.equal(await readFile(path.join(options.archive,'records.jsonl'),'utf8'),records);
  assert.equal(await readFile(path.join(options.archive,'result.json'),'utf8'),'old completed');
  assert.equal(await readFile(path.join(f.directory,'records.jsonl'),'utf8'),records);
  await assert.rejects(readFile(path.join(f.directory,'result.json')),{code:'ENOENT'});
  const metadata=JSON.parse(await readFile(path.join(options.archive,'recovery.json'),'utf8'));
  assert.equal(metadata.previousSessionId,'old-session');assert.equal(metadata.files.length,2);
  return 'recovered';
 }});
 assert.equal(result,'recovered');assert.equal(calls,2);
});
test('停止请求和其他错误不触发恢复，重复空消息最多重试一次',async t=>{
 const f=await setup(t);
 for(const [shouldStop,error] of [[()=>true,message],[()=>false,'authentication failed']]){
  let calls=0;
  await assert.rejects(runReviewWorkerWithRecovery({...f,shouldStop,run:async()=>{calls++;throw new Error(error);}}));
  assert.equal(calls,1);
 }
 let calls=0;
 await assert.rejects(runReviewWorkerWithRecovery({...f,run:async()=>{calls++;throw new Error(message);}}),/must not be empty/);
 assert.equal(calls,2);
});
