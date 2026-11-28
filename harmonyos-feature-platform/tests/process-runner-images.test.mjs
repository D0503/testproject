import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createProcessRunner } from '../lib/process-runner.mjs';
import { parseOpenCodeEvent } from '../lib/backends/opencode.mjs';

async function runEvent(line, { cli = true, chunkSize = 65536 } = {}) {
  const messages = [], sessions = [];
  const child = new EventEmitter();
  child.stdout = new PassThrough(); child.stderr = new PassThrough();
  const state = {};
  const runner = createProcessRunner({
    logs: { append: async (_id, message) => messages.push(message) },
    isStopping: () => false,
    saveSession: async (...args) => sessions.push(args),
    parseEvent: parseOpenCodeEvent,
    spawnProcess: () => {
      setImmediate(() => {
        for (let i = 0; i < line.length; i += chunkSize) child.stdout.write(line.slice(i, i + chunkSize));
        child.stdout.end(); child.stderr.end();
        setImmediate(() => child.emit('close', 0, null));
      });
      return child;
    },
  });
  await runner.program({executable:'fake',args:[],cwd:process.cwd()},state,{id:'test',stageId:'quality',cli});
  return {messages,sessions};
}

test('读图事件跨多个chunk超过20万字符仍完整解析，base64不进入日志', async () => {
 const base64 = 'A'.repeat(5 * 1024 * 1024);
 const line = JSON.stringify({type:'tool_use',sessionID:'session-image',part:{tool:'read',state:{status:'completed',attachments:[{type:'file',mime:'image/png',url:'data:image/png;base64,'+base64}]}}})+'\n';
 const result = await runEvent(line);
 assert.deepEqual(result.messages,['工具 read：completed']);
 assert.equal(result.sessions[0][2],'session-image');
});
test('同一chunk的长图片事件后仍处理错误事件', async () => {
 const image = JSON.stringify({type:'tool_use',part:{tool:'read',state:{status:'completed',attachments:[{url:'data:image/png;base64,'+'A'.repeat(500000)}]}}});
 await assert.rejects(runEvent(image+'\n'+JSON.stringify({type:'error',error:{message:'provider failed'}})+'\n',{chunkSize:1000000}),/provider failed/);
});
test('普通日志仍限制长度，不因是否同chunk收到换行而绕过', async () => {
 await assert.rejects(runEvent('x'.repeat(200001)+'\n',{cli:false,chunkSize:300000}),/输出过长/);
});
test('结构化协议仍有32MB上限并归类output_limit', async () => {
 await assert.rejects(runEvent('x'.repeat(32*1024*1024+1)), error => error.code === 'output_limit' || error.message.includes('输出过长'));
});
