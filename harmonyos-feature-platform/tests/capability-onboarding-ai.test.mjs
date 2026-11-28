import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm, chmod } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { generateCapability, onboardingPermissions, serializeOnboardingContext } from '../lib/capability-onboarding-ai.mjs';
import { validateModelingReview } from '../lib/capability-onboarding-modeling.mjs';

test('自动接入复用OpenCode JSON执行与权限隔离，只接收普通结果文件', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'onboard-cli-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const executable = path.join(root, 'opencode');
  await writeFile(executable, `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const config = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT);
if(config.model !== 'test/model' || !process.argv.includes('harmony-onboard')) process.exit(3);
if(config.permission['*'] !== 'deny' || config.permission.edit['*'] !== 'deny') process.exit(4);
if(!process.argv[3].includes('filePath 必须使用 "context.json"') || !process.argv[3].includes('filePath 必须使用 "result.json"')) process.exit(6);
const context = JSON.parse(fs.readFileSync('context.json'));
if(context.scope !== 'test') process.exit(5);
fs.writeFileSync('result.json', JSON.stringify({question:'需要确认哪种效果？'}));
console.log(JSON.stringify({type:'text',part:{text:'已写入结果'}}));
`);
  await chmod(executable, 0o700);
  const directory = path.join(root, 'work'), logs = [];
  const result = await generateCapability({ directory, model: 'test/model', context: { scope: 'test' },
    signal: new AbortController().signal, log: async message => logs.push(message), resolveExecutable: async () => executable });
  assert.equal(result.question, '需要确认哪种效果？');
  assert.ok(logs.includes('已写入结果'));
  const config = JSON.parse(await readFile(path.join(directory, 'opencode.json'), 'utf8'));
  assert.equal(config.permission.edit[path.join(directory, 'result.json')], 'allow');
  assert.equal(config.permission.edit['result.json'], 'allow');
});


test('接入权限同时匹配绝对与工程相对路径，默认拒绝其他文件和操作', async t => {
  const { execFileSync } = await import('node:child_process');
  const root = await mkdtemp(path.join(os.tmpdir(), 'onboard-permission-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', root]);
  const directory = path.join(root, 'data', 'ai', 'filter');
  const { mkdir, realpath } = await import('node:fs/promises');
  await mkdir(directory, { recursive: true });
  const permission = await onboardingPermissions(directory);
  const canonical = await realpath(directory);
  const match = (tool, file) => {
    let action = permission['*'];
    for (const [pattern, decision] of Object.entries(permission[tool] || {})) if (pattern === '*' || pattern === file) action = decision;
    return action;
  };
  for (const file of ['context.json', 'result.json']) {
    assert.equal(match('read', path.join(canonical, file)), 'allow');
    assert.equal(match('read', 'data/ai/filter/' + file), 'allow');
  }
  assert.equal(match('edit', 'data/ai/filter/result.json'), 'allow');
  for (const file of ['data/ai/filter/context.json', 'data/ai/filter/other.json', 'result.json', '../result.json']) assert.equal(match('edit', file), 'deny');
  for (const file of ['context.json', 'data/ai/other/context.json', '.env']) assert.equal(match('read', file), 'deny');
  assert.equal(permission['*'], 'deny');
});

test('真实OpenCode通过工程相对规则读取输入、写出结果，同时拒绝其他文件读写', { skip: !process.env.ONBOARDING_REAL_CLI, timeout: 90000 }, async t => {
  const { createServer } = await import('node:http');
  const { execFileSync } = await import('node:child_process');
  const { mkdir, realpath } = await import('node:fs/promises');
  const root = await mkdtemp(path.join(os.tmpdir(), 'onboard-real-permission-'));
  let server;
  t.after(async () => { server?.closeAllConnections(); if (server) await new Promise(resolve => server.close(resolve)); await rm(root, { recursive: true, force: true }); });
  execFileSync('git', ['init', '-q', root]);
  const directory = path.join(root, 'data', 'ai', 'filter');
  await mkdir(directory, { recursive: true });
  const canonical = await realpath(directory), result = { question: 'permission-probe-ok' };
  await writeFile(path.join(directory, 'forbidden.json'), 'SECRET_MUST_NOT_BE_READ');
  const requests = [];
  const actions = [
    ['read', { filePath: 'context.json' }],
    ['read', { filePath: path.join(canonical, 'forbidden.json') }],
    ['write', { filePath: path.join(canonical, 'context.json'), content: 'must-not-overwrite' }],
    ['write', { filePath: 'result.json', content: JSON.stringify(result) }],
  ];
  server = createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    const request = JSON.parse(body); requests.push(request);
    const step = requests.filter(r => r.tools?.length).length - 1;
    const action = request.tools?.length ? actions[step] : null;
    const delta = action ? { role: 'assistant', tool_calls: [{ index: 0, id: 'probe_' + step, type: 'function', function: { name: action[0], arguments: JSON.stringify(action[1]) } }] } : { role: 'assistant', content: 'done' };
    if (request.stream) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const base = { id: 'mock-' + step, object: 'chat.completion.chunk', created: 1, model: 'model' };
      res.write('data: ' + JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: null }] }) + '\n\n');
      res.write('data: ' + JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: action ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }) + '\n\n');
      res.end('data: [DONE]\n\n');
    } else {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ id: 'mock-' + step, object: 'chat.completion', created: 1, model: 'model', choices: [{ index: 0, message: delta, finish_reason: action ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const executable = path.join(root, 'opencode-probe');
  await writeFile(executable, `#!${process.execPath}
const { spawnSync } = require('node:child_process');
const config = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT);
config.provider = { test: { npm: '@ai-sdk/openai-compatible', name: 'Local Permission Probe', options: { baseURL: 'http://127.0.0.1:${server.address().port}/v1', apiKey: 'local-test-only' }, models: { model: { name: 'model', limit: {context: 128000, output: 4096} } } } };
const child = spawnSync(${JSON.stringify(process.env.ONBOARDING_REAL_CLI)}, ['--pure', ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, OPENCODE_CONFIG_CONTENT: JSON.stringify(config) } });
process.exit(child.status ?? 1);
`);
  await chmod(executable, 0o700);
  const logs = [];
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 60000);
  t.after(() => clearTimeout(timer));
  const output = await generateCapability({ directory, model: 'test/model', context: { scope: 'REAL_PERMISSION_INPUT' },
    signal: controller.signal, log: async message => logs.push(message), resolveExecutable: async () => executable });
  assert.deepEqual(output, result, logs.join('\n'));
  assert.equal(JSON.parse(await readFile(path.join(directory, 'context.json'), 'utf8')).scope, 'REAL_PERMISSION_INPUT');
  const toolResults = requests.filter(r => r.tools?.length).at(-1).messages.filter(m => m.role === 'tool');
  assert.ok(toolResults.some(m => JSON.stringify(m.content).includes('REAL_PERMISSION_INPUT')));
  assert.ok(!toolResults.some(m => JSON.stringify(m.content).includes('SECRET_MUST_NOT_BE_READ')));
  assert.ok(logs.filter(m => /error/.test(m)).length >= 2, '未授权的读取与写入应被拒绝');
});

test('模型未写出结果时报告可恢复的执行问题，不泄露底层ENOENT作为筛选结论', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'onboard-missing-result-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const executable = path.join(root, 'opencode');
  await writeFile(executable, `#!${process.execPath}\nconsole.log(JSON.stringify({type:'text',part:{text:'权限拒绝，未写出结果'}}));\n`);
  await chmod(executable, 0o700);
  await assert.rejects(generateCapability({ directory: path.join(root, 'work'), model: 'test/model', context: { phase: 'filter' },
    signal: new AbortController().signal, log: async () => {}, resolveExecutable: async () => executable }), /模型未写出 result.json.*读写权限/);
});


test('长正文和契约编码为短行且完整保留，批次清单先于正文防止漏读后续文档', () => {
  const long = ('权限说明\nAPI约束\t"引号"\\路径😀').repeat(2500);
  const context = { phase:'filter', scope:'MDM', documents: [
    {id:'root:0',content:'API导航'}, {id:'permission:0',content:long},
    {id:'faq:0',content:'常见问题'}, {id:'guide:0',content:'开发指南'},
  ], analyses:[{notes:long}], contract:long };
  const serialized = serializeOnboardingContext(context), parsed = JSON.parse(serialized);
  assert.deepEqual(parsed.inputManifest.documentPartIds, ['root:0','permission:0','faq:0','guide:0']);
  assert.ok(serialized.indexOf('documentPartIds') < serialized.indexOf('"documents"'));
  assert.ok(serialized.split('\n').every(line => line.length < 1200));
  assert.equal(parsed.documents[1].content.$textChunks.join(''), long);
  assert.equal(parsed.analyses[0].notes.$textChunks.join(''), long);
  assert.equal(parsed.contract.$textChunks.join(''), long);
  assert.equal(parsed.documents[3].content, '开发指南');
});

async function fakeRecoveryCLI(t,source){
 const root=await mkdtemp(path.join(os.tmpdir(),'onboard-recovery-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const executable=path.join(root,'opencode');await writeFile(executable,`#!${process.execPath}\n${source}`);await chmod(executable,0o700);
 return {root,executable,directory:path.join(root,'work')};
}
test('文档ID抄写错误反馈精确差异并自动修复，持续错误最多重试两次',async t=>{
 const f=await fakeRecoveryCLI(t,`const fs=require('node:fs');const n=fs.existsSync('attempt')?Number(fs.readFileSync('attempt')):0;fs.writeFileSync('attempt',String(n+1));
 const instruction=process.argv[3];const fixed=n>0 && instruction.includes('doc-20bf562cf3a363876776') && instruction.includes('doc-20bf562cf3a36876776');
 fs.writeFileSync('result.json',JSON.stringify({ready:true,notes:'结构依据',gaps:[],documentIds:[fixed?'doc-20bf562cf3a363876776':'doc-20bf562cf3a36876776']}));`);
 const args={...f,model:'test/model',context:{phase:'model'},signal:new AbortController().signal,log:async()=>{},resolveExecutable:async()=>f.executable,
 validateResult:r=>validateModelingReview(r,[{id:'doc-20bf562cf3a363876776',parts:[]}])};
 assert.deepEqual((await generateCapability(args)).documentIds,['doc-20bf562cf3a363876776']);
 assert.equal(await readFile(path.join(f.directory,'attempt'),'utf8'),'2');
 const stuck=await fakeRecoveryCLI(t,`const fs=require('node:fs');const n=fs.existsSync('attempt')?Number(fs.readFileSync('attempt')):0;fs.writeFileSync('attempt',String(n+1));fs.writeFileSync('result.json',JSON.stringify({ready:true,notes:'结构依据',gaps:[],documentIds:['wrong']}));`);
 await assert.rejects(generateCapability({...args,...stuck,resolveExecutable:async()=>stuck.executable}),e=>e.codeCategory==='model_validation');
 assert.equal(await readFile(path.join(stuck.directory,'attempt'),'utf8'),'3');
});
test('输出截断后已有完整且通过形状校验的文件可被接收',async t=>{
 const f=await fakeRecoveryCLI(t,`const fs=require('node:fs');fs.writeFileSync('result.json',JSON.stringify({ready:true}));console.log(JSON.stringify({type:'step_finish',sessionID:'ses_valid',part:{reason:'length'}}));`);
 const logs=[];const result=await generateCapability({...f,model:'test/model',context:{phase:'model'},signal:new AbortController().signal,log:async x=>logs.push(x),resolveExecutable:async()=>f.executable,validateResult:r=>{if(r.ready!==true)throw new Error('invalid')}});
 assert.equal(result.ready,true);assert.ok(logs.some(x=>x.includes('输出截断')));
});
test('无效工具调用自动续跑已保存会话，最多恢复两次',async t=>{
 const f=await fakeRecoveryCLI(t,`const fs=require('node:fs');const n=fs.existsSync('attempt')?Number(fs.readFileSync('attempt')):0;fs.writeFileSync('attempt',String(n+1));
 if(n===0){console.log(JSON.stringify({type:'tool_use',sessionID:'ses_resume',part:{tool:'write',state:{status:'error',error:"Model tried to call unavailable tool 'invalid'"}}}));}
 else{if(!process.argv.includes('ses_resume'))process.exit(4);fs.writeFileSync('result.json',JSON.stringify({question:'ok'}));}`);
 const recovery=[];const result=await generateCapability({...f,model:'test/model',context:{phase:'model'},signal:new AbortController().signal,log:async()=>{},onRecovery:async r=>recovery.push(r),resolveExecutable:async()=>f.executable});
 assert.equal(result.question,'ok');assert.equal(recovery.length,1);assert.equal(recovery[0].reason,'tool_protocol');
 assert.equal((JSON.parse(await readFile(path.join(f.directory,'recovery.json'),'utf8'))).sessionId,'ses_resume');
});
test('连续输出截断有自动恢复上限，不接受半截JSON',async t=>{
 const f=await fakeRecoveryCLI(t,`const fs=require('node:fs');const n=fs.existsSync('attempt')?Number(fs.readFileSync('attempt')):0;fs.writeFileSync('attempt',String(n+1));fs.writeFileSync('result.json','{"ready":');console.log(JSON.stringify({type:'step_finish',sessionID:'ses_limit',part:{reason:'length'}}));`);
 await assert.rejects(generateCapability({...f,model:'test/model',context:{phase:'model'},signal:new AbortController().signal,log:async()=>{},resolveExecutable:async()=>f.executable}),e=>e.codeCategory==='output_limit');
 assert.equal(await readFile(path.join(f.directory,'attempt'),'utf8'),'3');
});
test('完整生成截断交给分件调度，不原样重复大输出',async t=>{
 const f=await fakeRecoveryCLI(t,`console.log(JSON.stringify({type:'step_finish',sessionID:'ses_split',part:{reason:'length'}}));`);
 let recoveries=0;await assert.rejects(generateCapability({...f,model:'test/model',context:{phase:'merge',recoveryStrategy:'split'},signal:new AbortController().signal,log:async()=>{},onRecovery:async()=>recoveries++,resolveExecutable:async()=>f.executable}),e=>e.codeCategory==='output_limit');assert.equal(recoveries,0);
});
test('权限错误不自动重试且不使用旧结果',async t=>{
 const f=await fakeRecoveryCLI(t,`console.log(JSON.stringify({type:'tool_use',part:{tool:'write',state:{status:'error',error:'The user has specified a rule which prevents you from using this tool'}}}));`);
 const {mkdir}=await import('node:fs/promises');await mkdir(f.directory,{recursive:true});await writeFile(path.join(f.directory,'result.json'),JSON.stringify({question:'stale'}));
 let recoveries=0;await assert.rejects(generateCapability({...f,model:'test/model',context:{phase:'model'},signal:new AbortController().signal,log:async()=>{},onRecovery:async()=>recoveries++,resolveExecutable:async()=>f.executable}),/权限/);assert.equal(recoveries,0);
});

test('中途读取被拒绝后仍成功写出有效单元，不误报全阶段权限失败',async t=>{
 const f=await fakeRecoveryCLI(t,`const fs=require('node:fs');
 console.log(JSON.stringify({type:'tool_use',sessionID:'ses_incidental',part:{tool:'read',state:{status:'error',error:'The user has specified a rule which prevents you from using this tool'}}}));
 console.log(JSON.stringify({type:'tool_use',sessionID:'ses_incidental',part:{tool:'read',state:{status:'completed'}}}));
 fs.writeFileSync('result.json',JSON.stringify({scenarios:[{id:'EDM-S003'},{id:'EDM-S004'}]}));
 console.log(JSON.stringify({type:'tool_use',sessionID:'ses_incidental',part:{tool:'write',state:{status:'completed'}}}));
 console.log(JSON.stringify({type:'step_finish',sessionID:'ses_incidental',part:{reason:'stop'}}));`);
 const {validateGenerationResult}=await import('../lib/capability-onboarding-generation.mjs');
 const unit={kind:'scenarios',scenarioIds:['EDM-S003','EDM-S004']};const logs=[];let recoveries=0;
 const result=await generateCapability({...f,model:'test/model',context:{phase:'generate',generationUnit:unit},signal:new AbortController().signal,log:async m=>logs.push(m),onRecovery:async()=>recoveries++,resolveExecutable:async()=>f.executable,validateResult:r=>validateGenerationResult(r,unit)});
 assert.deepEqual(result.scenarios.map(s=>s.id),unit.scenarioIds);assert.equal(recoveries,0);
 assert.ok(logs.some(m=>m.includes('权限边界保持不变')));assert.ok(logs.some(m=>m.includes('当前阶段权限拒绝')));
});
test('偶发权限拒绝不能掩盖结果本身的场景漏项，仍执行单元校验',async t=>{
 const f=await fakeRecoveryCLI(t,`const fs=require('node:fs');console.log(JSON.stringify({type:'tool_use',part:{tool:'read',state:{status:'error',error:'permission denied'}}}));fs.writeFileSync('result.json',JSON.stringify({scenarios:[{id:'EDM-S003'}]}));`);
 const {validateGenerationResult}=await import('../lib/capability-onboarding-generation.mjs');const unit={kind:'scenarios',scenarioIds:['EDM-S003','EDM-S004']};
 await assert.rejects(generateCapability({...f,model:'test/model',context:{phase:'generate',generationUnit:unit},signal:new AbortController().signal,log:async()=>{},resolveExecutable:async()=>f.executable,validateResult:r=>validateGenerationResult(r,unit)}),e=>e.codeCategory==='generation_contract');
});
test('同一轮中断留下的完整文件可校验复用，不必重新调用模型；输入变化不复用',async t=>{
 const f=await fakeRecoveryCLI(t,`console.log(JSON.stringify({type:'tool_use',sessionID:'ses_preserved',part:{tool:'write',state:{status:'error',error:'permission denied'}}}));`);
 const args={...f,model:'test/model',context:{phase:'model',scope:'same'},signal:new AbortController().signal,log:async()=>{},resolveExecutable:async()=>f.executable,validateResult:r=>{if(r.ready!==true)throw new Error('invalid result')}};
 await assert.rejects(generateCapability(args),e=>e.codeCategory==='permission');
 await writeFile(path.join(f.directory,'result.json'),JSON.stringify({ready:true}));
 const result=await generateCapability({...args,resolveExecutable:async()=>assert.fail('完整且匹配本轮输入的结果不应重新调用模型')});assert.equal(result.ready,true);
 await assert.rejects(generateCapability({...args,context:{phase:'model',scope:'changed'}}),e=>e.codeCategory==='permission');
});
test('执行器致命错误不能被碰巧存在的结果文件掩盖',async t=>{
 const f=await fakeRecoveryCLI(t,`const fs=require('node:fs');fs.writeFileSync('result.json',JSON.stringify({ready:true}));console.log(JSON.stringify({type:'error',error:{message:'permission denied'}}));`);
 await assert.rejects(generateCapability({...f,model:'test/model',context:{phase:'model'},signal:new AbortController().signal,log:async()=>{},resolveExecutable:async()=>f.executable}),/permission denied/);
});

test('已知致命失败留下的文件在下次重试时也不能当成完成结果复用',async t=>{
 const f=await fakeRecoveryCLI(t,`const fs=require('node:fs');console.log(JSON.stringify({type:'text',sessionID:'ses_fatal',part:{text:'started'}}));fs.writeFileSync('result.json',JSON.stringify({ready:true}));console.log(JSON.stringify({type:'error',error:{message:'permission denied'}}));`);
 let calls=0;const args={...f,model:'test/model',context:{phase:'model'},signal:new AbortController().signal,log:async()=>{},resolveExecutable:async()=>{calls++;return f.executable}};
 await assert.rejects(generateCapability(args),/permission denied/);
 await assert.rejects(generateCapability(args),/permission denied/);assert.equal(calls,2);
});
