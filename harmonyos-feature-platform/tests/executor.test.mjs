import { test } from 'node:test';
import {createVerificationPreparation} from '../lib/verification-preparation.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat, access, cp } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createExecutor } from '../lib/executor.mjs';
import { createStore } from '../lib/store.mjs';
import { createSettingsService } from '../lib/services/settings-service.mjs';
import { checkpointOutputs } from '../lib/workflow.mjs';
import { buildOpenCodeCommand, parseOpenCodeEvent, hasEmptyAssistantMessage } from '../lib/backends/opencode.mjs';
import { reviewReferenceFiles } from '../lib/review-agent.mjs';
import { engineSkillRoot } from '../lib/engine-skill.mjs';
import {resourceHash} from '../lib/agent-resources.mjs';

async function fixture(t, options = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'harmony-executor-')),
    engineRoot = path.join(root, 'engine'),
    dataRoot = path.join(root, 'data');
  await mkdir(path.join(engineRoot, 'capabilities'), { recursive: true });
  await writeFile(path.join(engineRoot, 'SKILL.md'), '---\nname: harmonyos-feature-engineering\ndescription: fixture\n---');
  await writeFile(
    path.join(engineRoot, 'capabilities/registry.json'),
    JSON.stringify({
      features: [{ id: 'demo', displayName: 'Demo', status: 'ready', scenarios: 'capabilities/demo.json' }],
    }),
  );
  await writeFile(
    path.join(engineRoot, 'capabilities/demo.json'),
    JSON.stringify({ featureId: 'demo', scenarios: [{id:'DEMO-S001'},{id:'DEMO-S002'}] }),
  );
  await mkdir(path.join(engineRoot, 'scripts'));
  for (const name of ['prepare-review.mjs', 'validate-report.mjs', 'validate-development-report.mjs', 'derive-criteria.mjs'])
    await writeFile(path.join(engineRoot, 'scripts', name), '// fixture');
  for (const file of reviewReferenceFiles) {
    await mkdir(path.dirname(path.join(engineRoot, file)), { recursive: true });
    await writeFile(path.join(engineRoot, file), await readFile(new URL('../engine/' + file, import.meta.url)));
  }
  const fake = path.join(root, 'fake-cli.mjs');
  await writeFile(
    fake,
    `import {writeFile,readFile} from 'node:fs/promises';import path from 'node:path';
  const skill=path.join(process.cwd(),'.opencode/skills/harmonyos-feature-engineering/SKILL.md');
  await readFile(skill,'utf8');
  const permission=JSON.parse(process.env.OPENCODE_CONFIG_CONTENT).permission;
  if(permission.skill['harmonyos-feature-engineering']!=='allow'||permission.edit[path.dirname(skill)+'/**']!=='deny')throw new Error('skill permission missing');
  const prompt=process.argv[3];if(prompt.includes('先读取 '))throw new Error('legacy skill prompt');const task=JSON.parse(prompt.split('任务 JSON：\\n')[1].split('\\n本轮工作目录：')[0]);
  const file=prompt.match(/在 (.*\\/result.json) 写入严格 JSON/)[1];const stageId=path.basename(path.dirname(file));
  if(task.name==='compile-gate' && stageId==='implement')await writeFile(path.join(path.dirname(file),'permission-snapshot.json'),JSON.stringify(permission));
  const sessionIndex=process.argv.indexOf('--session');let sessionId=sessionIndex>=0?process.argv[sessionIndex+1]:'session-'+stageId;
  if(['image-transient','image-transient-twice','image-transient-then-unknown','image-invalid-explicit'].includes(task.name)&&stageId==='quality'){
    const marker=path.join(path.dirname(file),'image-condition.json');let count=0;try{count=JSON.parse(await readFile(marker,'utf8')).count;}catch{}
    const imagePath=path.join(path.dirname(file),'specific.png');
    await writeFile(marker,JSON.stringify({count:count+1,resumed:sessionIndex>=0,session:sessionId}));
    if(count===0 || (['image-transient-twice','image-transient-then-unknown'].includes(task.name) && count===1)){
      await writeFile(imagePath,task.name.startsWith('image-transient') ? Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==','base64') : Buffer.from('corrupt'));
      process.stdout.write(JSON.stringify({type:'text',sessionID:'image-condition-session',part:{text:'image was sent'}})+'\\n');
      const error=task.name==='image-transient-then-unknown' && count===1 ? 'provider unavailable' : task.name.startsWith('image-transient') ? 'image "'+imagePath+'" transfer timeout' : 'failed to decode image "'+imagePath+'"';
      process.stdout.write(JSON.stringify({type:'error',error:{message:error}})+'\\n');process.exit(0);
    }
    if(task.name==='image-invalid-explicit' && !Object.entries(permission.read).some(([key,value])=>key.endsWith('/specific.png')&&value==='deny'))throw new Error('invalid image not isolated');
  }
  if(task.name==='image-invalid-explicit' && stageId==='evidence' && !Object.entries(permission.read).some(([key,value])=>key.endsWith('/specific.png')&&value==='deny'))throw new Error('invalid image lost protection across stages');
  if(task.name==='image-'+stageId || (task.name==='image-recovered'&&['quality','verify'].includes(stageId)&&sessionIndex>=0)){
    await writeFile(path.join(path.dirname(file),'partial-image-evidence.txt'),'preserve image evidence');
    process.stdout.write(JSON.stringify({type:'text',sessionID:sessionId,part:{text:'partial image progress'}})+'\\n');
    process.stdout.write(JSON.stringify({type:'error',error:{message:'failed to decode image: fixture.png'}})+'\\n');process.exit(0);
  }
  if((task.name.startsWith('image-auto-')&&stageId===task.name.slice('image-auto-'.length))||(task.name==='image-always'&&stageId==='quality')){
    const marker=path.join(path.dirname(file),'image-attempt.json');let count=0;try{count=JSON.parse(await readFile(marker,'utf8')).count;}catch{}
    await writeFile(marker,JSON.stringify({count:count+1,resumed:sessionIndex>=0}));
    if(count===0||task.name==='image-always'){
      await writeFile(path.join(path.dirname(file),'partial-image-evidence.txt'),'preserve image evidence');
      await writeFile(file,'unfinished result');
      process.stdout.write(JSON.stringify({type:'text',sessionID:'image-poisoned-session',part:{text:'partial image progress'}})+'\\n');
      process.stdout.write(JSON.stringify({type:'error',error:{message:'failed to decode image: fixture.png'}})+'\\n');process.exit(0);
    }
  }
  if((task.name.startsWith('empty-auto-')&&stageId===task.name.slice('empty-auto-'.length))||(task.name==='empty-always'&&stageId==='quality')){
    const marker=path.join(path.dirname(file),'empty-attempt.json');let count=0;try{count=JSON.parse(await readFile(marker,'utf8')).count;}catch{}
    await writeFile(marker,JSON.stringify({count:count+1,resumed:sessionIndex>=0}));
    if(count===0||task.name==='empty-always'){
      await writeFile(path.join(path.dirname(file),'partial-evidence.txt'),'preserve this evidence');
      await writeFile(file,'incomplete result');
      process.stdout.write(JSON.stringify({type:'text',sessionID:'poisoned-session',part:{text:'partial progress'}})+'\\n');
      process.stdout.write(JSON.stringify({type:'error',error:{message:"the message at position 59 with role 'assistant' must not be empty"}})+'\\n');process.exit(0);
    }
  }
  if(sessionId==='poisoned-session'){process.stdout.write(JSON.stringify({type:'error',error:{message:"the message at position 82 with role 'assistant' must not be empty"}})+'\\n');process.exit(0);}
  if(task.name==='lost-session'&&stageId==='quality')sessionId=undefined;
  if(task.name==='changed-session'&&stageId==='evidence')sessionId='unexpected-session';
  if(task.name==='lost-development-session'&&stageId==='verify')sessionId=undefined;
  if(task.name==='changed-development-session'&&stageId==='verify')sessionId='unexpected-session';
  if(task.name==='tamper-skill'&&stageId==='quality')await writeFile(skill,'tampered');
  process.stdout.write(JSON.stringify({type:'text',sessionID:sessionId,part:{text:'阶段进度说明：'+stageId}})+'\\n');
  await writeFile(path.join(path.dirname(file),'environment.json'),JSON.stringify({sdk:process.env.DEVECO_SDK_HOME,studio:process.env.DEVECO_CLI_STUDIO_PATH,binding:process.env.HARMONY_BUILD_ENVIRONMENT}));
  if(task.name==='diagnose-wait' && stageId==='quality'){
    const marker=path.join(path.dirname(file),'diagnose-count');let count=0;try{count=Number(await readFile(marker,'utf8'));}catch{}
    await writeFile(marker,String(count+1));
    if(!count)await writeFile(file,JSON.stringify({stageId,status:'failed',summary:'临时故障，设备状态未知',data:{}}));
    else await writeFile(file,JSON.stringify({stageId,status:'waiting',summary:'无法安全确认，请处理',questions:['请确认设备状态'],data:{}}));
  }
  else if(task.name==='hang'){process.on('SIGTERM',()=>setTimeout(()=>process.exit(0),160));setInterval(()=>{},10000);}
  else if(task.name==='error'){process.stdout.write(JSON.stringify({type:'error',error:{message:'provider failed'}})+'\\n');process.exit(0);}
  else if(task.name==='wait'&&stageId==='quality'&&!task.userReplies?.length){
    await writeFile(file,JSON.stringify({stageId,status:'waiting',summary:'需要审查范围',questions:['请明确范围'],data:{}}));
  } else {
    const evidence=path.join(path.dirname(file),'evidence.json');
    await writeFile(evidence,JSON.stringify({stageId,actual:'fixture'}));
    const stageIdOut=task.name==='bad-stage'?'wrong':stageId;
    await writeFile(file,JSON.stringify({stageId:stageIdOut,status:'completed',summary:'阶段结果 '+stageId,data:{evidence}}));
  }
  `,
  );
  const source = path.join(root, 'source.md');
  await writeFile(source, '# 测试资料');
  const store = await createStore(dataRoot);
  const stageValidator = async (ctx) => {
    if (ctx.task.name === 'invalid' && ctx.stage.id === 'quality') throw new Error('阶段门禁失败');
    if (ctx.stage.id === 'deliver') return { data: { artifacts: [], result: { summary: '交付完成' } }, outputs: [] };
    return { data: ctx.data, outputs: await checkpointOutputs([ctx.data.evidence], [ctx.workspace, ctx.delivery]) };
  };
  const start = (opts) =>
    createExecutor({
      store,
      engineRoot,
      dataRoot,
      resolveExecutable: async () => process.execPath,
      spawnProcess: (_executable, args, settings) => spawn(process.execPath, ['freeze-snapshot.mjs','derive-criteria.mjs'].some(name=>args[0]?.endsWith(name)) ? args : [fake, ...args], settings),
      stageValidator,
      ...options,
      ...opts,
      stageValidator: async ctx => {
        if (ctx.stage.id === 'prepare') {
          const evidence = path.join(ctx.workspace, 'work', 'prepared.json');
          await writeFile(evidence, JSON.stringify(ctx.data));
          ctx = { ...ctx, data: { ...ctx.data, evidence } };
        }
        return (opts?.stageValidator || options.stageValidator || stageValidator)(ctx);
      },
    });
  let executor = await start();
  t.after(async () => {
    await executor.shutdown();
    await rm(root, { recursive: true, force: true });
  });
  async function add(name) {
    const id = 'HE-' + name;
    await store.update((s) =>
      s.tasks.push({
        id,
        name,
        mode: 'review',
        goal: 'test',
        feature: 'demo',
        scenarios: [],
        status: 'pending',
        artifacts: [],
        target: '',
        project: '',
        sourceType: 'path',
        source,
        model: 'provider/task',
      }),
    );
    return id;
  }
  async function wait(id, status) {
    const until = Date.now() + 6000;
    while (Date.now() < until) {
      const task = store.read().tasks.find((t) => t.id === id);
      if (task.status === status && (['running', 'queued', 'pausing', 'cancelling'].includes(status) || !executor.activity(id))) return task;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('等待状态超时');
  }
  return {
    root,
    store,
    get executor() {
      return executor;
    },
    add,
    wait,
    start,
    restart: async () => {
      await executor.shutdown();
      executor = await start();
    },
  };
}

test('真实进程按顺序逐阶段执行，日志在文件，状态只有校验后完成', async (t) => {
  const f = await fixture(t),
    id = await f.add('success');
  await f.executor.run(id);
  const task = await f.wait(id, 'done');
  assert.deepEqual(
    task.stages.map((s) => s.status),
    ['completed', 'completed', 'completed', 'completed'],
  );
  assert.equal(task.stage, 4);
  assert.equal(task.logs, undefined);
  const entries = (await f.executor.logStore.read(id)).logs;
  assert.deepEqual(
    entries.filter((l) => l.message.startsWith('开始阶段')).map((l) => l.stageId),
    ['prepare', 'quality', 'evidence', 'deliver'],
  );
  assert.ok(entries.some((l) => l.message.includes('阶段进度说明')));
  assert.equal(task.stages[0].sessionId, undefined);
  assert.equal(entries.some(entry => entry.stageId === 'prepare' && entry.message.startsWith('调用 OpenCode')), false);
});

test('慢预检期间可立即取消其他运行任务和本次启动，预检返回后不再启动已取消任务', {timeout:10000}, async t => {
  let entered, release;
  const ready=new Promise(resolve=>entered=resolve), gate=new Promise(resolve=>release=resolve);
  const f=await fixture(t,{preflightChecker:async ({task})=>{
    if(task.name==='slow-preflight') { entered(); await gate; }
    return {ok:true,checks:[]};
  }});
  const hang=await f.add('hang'), slow=await f.add('slow-preflight'), pending=await f.add('cancel-pending');
  await f.executor.run(hang);
  for(let i=0;i<100;i++) {
    if((await f.executor.logStore.read(hang)).logs.some(log=>log.message.includes('阶段进度'))) break;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  const starting=f.executor.run(slow);
  const rejected=assert.rejects(starting,/本次执行已取消/);
  try {
    await ready;
    await assert.rejects(f.executor.run(slow),/正在准备执行/);
    const cancellation=Promise.all([f.executor.cancel(hang),f.executor.cancel(pending),f.executor.cancel(slow)]);
    await Promise.race([cancellation,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('取消被慢预检阻塞')),2000);timer.unref();})]);
    await f.wait(hang,'cancelled');
    assert.equal(f.store.read(s=>s.tasks.find(task=>task.id===pending).status),'cancelled');
    assert.equal(f.store.read(s=>s.tasks.find(task=>task.id===slow).status),'cancelled');
  } finally { release(); await rejected; }
  assert.equal(f.store.read(s=>s.tasks.find(task=>task.id===slow).executions),undefined);
});

test('关停与取得执行权交错时不会启动新任务，返回前释放工程占用', {timeout:10000}, async t => {
  let resolutions=0, entered, release;
  const ready=new Promise(resolve=>entered=resolve), gate=new Promise(resolve=>release=resolve);
  const f=await fixture(t,{resolveExecutable:async()=>{resolutions++;return process.execPath;}});
  const id=await f.add('shutdown-acquisition');
  await f.store.update(s=>{s.tasks[0].status='queued';s.tasks[0].stages=[];});
  const update=f.store.update.bind(f.store);let blocked=false;
  f.store.update=fn=>update(async s=>{
    const result=await fn(s);
    if(!blocked&&s.tasks[0].status==='running') {blocked=true;entered();await gate;}
    return result;
  });
  const draining=f.executor.reschedule();
  try {
    await ready;
    const closing=f.executor.shutdown();release();
    await Promise.all([draining,closing]);
    assert.equal(resolutions,0);
    assert.equal(f.store.read().tasks[0].status,'interrupted');
    assert.equal(f.store.read().tasks[0].projectAccess,undefined);
    assert.equal(f.store.read().tasks[0].workspace,undefined);
  } finally {release();}
});

test('取消状态尚在落盘时，已取得执行权的排队任务也不能启动进程', {timeout:10000}, async t => {
  let observe=false, resolutions=0, acquired, releaseAcquire, cancelling, releaseCancel;
  const acquiredGate=new Promise(resolve=>acquired=resolve), acquireWait=new Promise(resolve=>releaseAcquire=resolve);
  const cancelGate=new Promise(resolve=>cancelling=resolve), cancelWait=new Promise(resolve=>releaseCancel=resolve);
  const f=await fixture(t,{resolveExecutable:async()=>{if(observe)resolutions++;return process.execPath;}});
  const hang=await f.add('hang'), next=await f.add('cancel-acquired');
  await f.executor.run(hang);await f.executor.run(next);
  await f.store.update(s=>{s.settings.concurrency='2';});
  const update=f.store.update.bind(f.store);let acquisitionHeld=false, cancellationHeld=false;
  f.store.update=fn=>update(async s=>{
    const result=await fn(s), task=s.tasks.find(task=>task.id===next);
    if(!acquisitionHeld&&task.status==='running') {acquisitionHeld=true;acquired();await acquireWait;}
    if(!cancellationHeld&&['cancelled','cancelling'].includes(task.status)) {cancellationHeld=true;cancelling();await cancelWait;}
    return result;
  });
  const draining=f.executor.reschedule();
  try {
    await acquiredGate;observe=true;
    const cancelled=f.executor.cancel(next);releaseAcquire();await cancelGate;
    await new Promise(resolve=>setTimeout(resolve,80));
    assert.equal(resolutions,0);
    releaseCancel();await Promise.all([draining,cancelled]);
    await f.wait(next,'cancelled');
    assert.equal(f.store.read(s=>s.tasks.find(task=>task.id===next).executions),undefined);
  } finally {releaseAcquire();releaseCancel();}
  await f.executor.cancel(hang);await f.wait(hang,'cancelled');
});
test('中间门禁失败保留已完成阶段，后续不执行', async (t) => {
  const f = await fixture(t),
    id = await f.add('invalid');
  await f.executor.run(id);
  const task = await f.wait(id, 'failed');
  assert.deepEqual(
    task.stages.map((s) => s.status),
    ['completed', 'failed', 'pending', 'pending'],
  );
  assert.equal(task.stage, 1);
  assert.match(task.stages[1].error, /阶段门禁/);
  const bad = await f.add('bad-stage');
  await f.executor.run(bad);
  assert.equal((await f.wait(bad, 'failed')).stages[1].status, 'failed');
});
test('等待回答后只续接当前阶段，检查点被修改则拒绝复用', async (t) => {
  const f = await fixture(t),
    id = await f.add('wait');
  await f.executor.run(id);
  const waiting = await f.wait(id, 'waiting');
  assert.equal(waiting.stages[0].status, 'completed');
  assert.equal(waiting.stages[1].status, 'waiting');
  await assert.rejects(f.executor.run(id), /回答/);
  await f.executor.run(id, '范围已明确');
  await f.wait(id, 'done');
  const entries = (await f.executor.logStore.read(id)).logs;
  assert.equal(entries.filter((l) => l.message === '开始阶段：资料准备').length, 1);
});
test('取消先显示 cancelling，进程退出后才 cancelled，后续队列才能运行', async (t) => {
  const f = await fixture(t),
    hang = await f.add('hang'),
    next = await f.add('success');
  await f.executor.run(hang);
  // Wait until the CLI emitted output, so the process has registered its delayed SIGTERM handler.
  for (let i = 0; i < 100; i++) {
    if ((await f.executor.logStore.read(hang)).logs.some((l) => l.message.includes('阶段进度'))) break;
    await new Promise((r) => setTimeout(r, 10));
  }
  await f.executor.run(next);
  assert.equal(f.store.read().tasks.find((t) => t.id === next).status, 'queued');
  const cancelling = await f.executor.cancel(hang);
  assert.equal(cancelling.status, 'cancelling');
  assert.equal(f.store.read().tasks.find((t) => t.id === next).status, 'queued');
  await assert.rejects(f.executor.run(hang), /已运行/);
  await f.wait(hang, 'cancelled');
  await f.wait(next, 'done');
});
test('执行超时和错误事件不标记阶段完成，重启恢复为 interrupted', async (t) => {
  const f = await fixture(t, { timeoutMs: 120 }),
    id = await f.add('hang');
  await f.executor.run(id);
  assert.match((await f.wait(id, 'failed')).summary, /超时/);
  const error = await f.add('error');
  await f.executor.run(error);
  await f.wait(error, 'failed');
  await f.store.update((s) => {
    s.tasks[0].status = 'running';
    s.tasks[0].stages[0].status = 'running';
  });
  await f.restart();
  assert.equal(f.store.read().tasks[0].status, 'interrupted');
  assert.equal(f.store.read().tasks[0].stages[0].status, 'interrupted');
});
test('保存并发数立即调度排队任务，降低上限不终止已有任务', async (t) => {
  const f = await fixture(t);
  const first = await f.add('hang');
  const second = await f.add('wait');
  await f.executor.run(first);
  await f.executor.run(second);
  assert.equal(f.store.read().tasks.find(task => task.id === second).status, 'queued');
  const settings = createSettingsService(f.store, f.executor);
  await settings.save({ concurrency: '2' });
  assert.equal(f.store.read().tasks.find(task => task.id === second).status, 'running');
  await settings.save({ concurrency: '1' });
  assert.equal(f.store.read().tasks.find(task => task.id === first).status, 'running');
  const third = await f.add('success');
  await f.executor.run(third);
  assert.equal(f.store.read().tasks.find(task => task.id === third).status, 'queued');
  await f.wait(second, 'waiting');
  assert.equal(f.store.read().tasks.find(task => task.id === third).status, 'queued');
  await f.executor.cancel(first);
  await f.wait(third, 'done');
});
test('关闭阶段总时限时进程持续运行，仍可手动取消', async (t) => {
  const f = await fixture(t, { timeoutMs: 0 });
  const id = await f.add('hang');
  await f.executor.run(id);
  const deadline = Date.now() + 3000;
  while (!f.executor.activity(id) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
  assert.ok(f.executor.activity(id));
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(f.store.read().tasks.find(task => task.id === id).status, 'running');
  await f.executor.cancel(id);
  await f.wait(id, 'cancelled');
});
test('同一业务工程任务在并发度 2 时串行', async (t) => {
  const f = await fixture(t),
    project = path.join(f.root, 'business');
  await mkdir(project);
  const first = await f.add('hang'),
    second = await f.add('success');
  await f.store.update((s) => {
    s.settings.concurrency = '2';
    for (const task of s.tasks) {
      task.target = 'existing';
      task.project = project;
    }
  });
  await f.executor.run(first);
  await f.executor.run(second);
  assert.equal(f.store.read().tasks.find((t) => t.id === second).status, 'queued');
  await f.executor.cancel(first);
  await f.wait(second, 'done');
});
test('命令按阶段限制业务工程编辑，内部回合不推进阶段', () => {
  const c = buildOpenCodeCommand({
    executable: 'opencode',
    task: { mode: 'development', allowProjectEdit: false, allowedScripts: [] },
    settings: { model: 'test/model' },
    workspace: '/run',
    engineRoot: '/engine',
    projectPath: '/business',
    prompt: 'goal',
  });
  const config = JSON.parse(c.env.OPENCODE_CONFIG_CONTENT);
  assert.deepEqual(config.skills.paths, ['/engine']);
  assert.deepEqual(config.permission.skill, { '*': 'deny', 'harmonyos-feature-engineering': 'allow' });
  assert.equal(config.permission.edit['/business/**'], 'deny');
  assert.equal(config.permission.bash['*'], 'deny');
  assert.equal(config.permission.task, 'deny');
  assert.equal(config.permission.edit['/engine/**'], 'deny');
  assert.match(config.agent['harmony-resolve'].prompt, /当前阶段 Shell 权限/);
  assert.match(config.agent['harmony-resolve'].prompt, /遇到权限拒绝时不要重试/);
  const denied = parseOpenCodeEvent(JSON.stringify({ type: 'tool_use', part: {
    tool: 'bash', state: { status: 'error', error: 'The user has specified a rule which prevents you from using this specific tool call. Here are some of the relevant rules [{"permission":"*"}]' },
  } }));
  assert.equal(denied.toolError, true);
  assert.match(denied.message, /当前阶段权限拒绝/);
  assert.doesNotMatch(denied.message, /permission/);
  assert.equal(parseOpenCodeEvent('{"type":"step_finish","part":{"reason":"tool-calls"}}').message, '');
});

test('等待状态前序产物变动时拒绝续接', async (t) => {
  const f = await fixture(t),
    id = await f.add('wait');
  await f.executor.run(id);
  const task = await f.wait(id, 'waiting');
  await writeFile(task.stages[0].outputs[0].path, 'changed');
  await assert.rejects(f.executor.run(id, '继续'), /已变化/);
  assert.equal(f.store.read().tasks[0].status, 'waiting');
});

test('运行和正在终止的任务不能删除，终止后删除保留交付文件', async (t) => {
  const f = await fixture(t),
    id = await f.add('hang');
  await f.executor.run(id);
  for (let i = 0; i < 100; i++) {
    if ((await f.executor.logStore.read(id)).logs.some((l) => l.message.includes('阶段进度'))) break;
    await new Promise((r) => setTimeout(r, 10));
  }
  const task = f.store.read().tasks[0],
    report = path.join(task.delivery, 'keep.md');
  await writeFile(report, '交付结果');
  await assert.rejects(f.executor.remove(id), /先取消/);
  await f.executor.cancel(id);
  await assert.rejects(f.executor.remove(id), /先取消/);
  await f.wait(id, 'cancelled');
  await f.executor.remove(id);
  assert.equal(f.store.read().tasks.length, 0);
  assert.equal(await readFile(report, 'utf8'), '交付结果');
  assert.deepEqual((await f.executor.logStore.read(id)).logs, []);
});

test('删除任务不会删除仍被其他任务引用的上传', async (t) => {
  const f = await fixture(t),
    first = await f.add('success'),
    second = await f.add('wait');
  await f.store.update((s) => {
    s.uploads.push({ id: 'U-shared', name: 'shared.md' });
    for (const task of s.tasks) task.uploadId = 'U-shared';
  });
  await writeFile(path.join(f.root, 'data/uploads/U-shared'), 'shared');
  await f.executor.remove(first);
  assert.equal(await readFile(path.join(f.root, 'data/uploads/U-shared'), 'utf8'), 'shared');
  assert.equal(f.store.read().uploads.length, 1);
  await f.executor.remove(second);
  assert.equal(f.store.read().uploads.length, 0);
});

test('删除任务清理全部验证签名数据，其他任务数据和交付文件保留', async t => {
  const f=await fixture(t), id=await f.add('delete-signing'), other=await f.add('keep-signing');
  const home=path.join(f.root,'data','verification');
  for(const taskId of [id,other]) {
    await mkdir(path.join(home,taskId),{recursive:true});
    await writeFile(path.join(home,taskId,'signing-before.json'),'synthetic-secret');
    await writeFile(path.join(home,taskId,'signing.json'),'fingerprint');
  }
  const delivery=path.join(f.root,'delivered.md'); await writeFile(delivery,'keep report');
  await f.executor.remove(id);
  await assert.rejects(access(path.join(home,id)),{code:'ENOENT'});
  assert.equal(await readFile(path.join(home,other,'signing-before.json'),'utf8'),'synthetic-secret');
  assert.equal(await readFile(delivery,'utf8'),'keep report');
  assert.equal(f.store.read().tasks[0].id,other);
});

test('重启回收历史已删除任务的验证目录，保留现存任务的签名准备快照', async t => {
  const f=await fixture(t), id=await f.add('retained-signing');
  const home=path.join(f.root,'data','verification');
  for(const taskId of [id,'HE-orphan']) {
    await mkdir(path.join(home,taskId),{recursive:true});
    await writeFile(path.join(home,taskId,'signing-before.json'),'snapshot');
  }
  await f.restart();
  await assert.rejects(access(path.join(home,'HE-orphan')),{code:'ENOENT'});
  assert.equal(await readFile(path.join(home,id,'signing-before.json'),'utf8'),'snapshot');
});

test('请求暂停只在门禁成功后停止，恢复跳过已完成阶段并复用工作目录', async (t) => {
  let reached, release;
  const entered = new Promise((r) => (reached = r)),
    gate = new Promise((r) => (release = r));
  const f = await fixture(t, {
      stageValidator: async (ctx) => {
        if (ctx.stage.id === 'prepare') {
          reached();
          await gate;
        }
        if (ctx.stage.id === 'deliver') return { data: { artifacts: [], result: { summary: '交付' } }, outputs: [] };
        return { data: ctx.data, outputs: await checkpointOutputs([ctx.data.evidence], [ctx.workspace, ctx.delivery]) };
      },
    }),
    id = await f.add('pause');
  await f.executor.run(id);
  await entered;
  const before = f.store.read().tasks[0];
  assert.equal((await f.executor.pause(id)).status, 'pausing');
  assert.equal(f.store.read().tasks[0].stages[0].status, 'running');
  release();
  const paused = await f.wait(id, 'paused');
  assert.equal(paused.stage, 1);
  assert.equal(paused.stages[1].status, 'pending');
  await access(engineSkillRoot(paused.workspace));
  await f.executor.run(id);
  const done = await f.wait(id, 'done');
  assert.equal(done.workspace, before.workspace);
  assert.equal(done.delivery, before.delivery);
  await assert.rejects(access(engineSkillRoot(done.workspace)), {code:'ENOENT'});
  assert.equal((await f.executor.logStore.read(id)).logs.filter((l) => l.message === '开始阶段：资料准备').length, 1);
});
test('暂停检查点被改动时拒绝恢复；暂停请求期间取消优先', async (t) => {
  let reached, release;
  const entered = new Promise((r) => (reached = r)),
    gate = new Promise((r) => (release = r));
  const f = await fixture(t, {
      stageValidator: async (ctx) => {
        reached();
        await gate;
        return { data: ctx.data, outputs: await checkpointOutputs([ctx.data.evidence], [ctx.workspace, ctx.delivery]) };
      },
    }),
    id = await f.add('pause-change');
  await f.executor.run(id);
  await entered;
  await f.executor.pause(id);
  release();
  const paused = await f.wait(id, 'paused');
  await writeFile(paused.stages[0].outputs[0].path, 'changed');
  await assert.rejects(f.executor.run(id), /已变化/);
  const hang = await f.add('hang');
  await f.executor.run(hang);
  await f.executor.pause(hang);
  assert.equal((await f.executor.cancel(hang)).status, 'cancelling');
  await f.wait(hang, 'cancelled');
});

test('明确重新执行使用新版并保留历史绑定', async (t) => {
  const f = await fixture(t),
    id = await f.add('wait');
  await f.executor.run(id);
  const old = await f.wait(id, 'waiting');
  const snapshot = engineSkillRoot(old.workspace);
  assert.ok(old.capabilityBinding.engineHash);
  assert.equal(await readFile(path.join(snapshot, 'SKILL.md'), 'utf8'), '---\nname: harmonyos-feature-engineering\ndescription: fixture\n---');
  await writeFile(path.join(f.root, 'engine/SKILL.md'), '---\nname: harmonyos-feature-engineering\ndescription: upgraded\n---');
  assert.equal(f.store.read().tasks[0].workspace, old.workspace);
  await f.executor.run(id, '继续', { restart: true });
  const current = await f.wait(id, 'done');
  assert.notEqual(current.capabilityBinding.engineHash, old.capabilityBinding.engineHash);
  assert.notEqual(current.workspace, old.workspace);
  assert.equal(current.executions.length, 2);
  assert.equal(current.executions[0].capabilityBinding.engineHash, old.capabilityBinding.engineHash);
});
test('旧 Agent 副本完整时继续使用绑定实现，新任务使用当前 Agent', async t => {
  const f=await fixture(t), id=await f.add('wait');
  await f.executor.run(id);
  const waiting=await f.wait(id,'waiting');
  const oldRoot=path.join(f.root,'old-agent');
  await cp(waiting.agentBinding.root,oldRoot,{recursive:true});
  await writeFile(path.join(oldRoot,'prompts/quality.md'),'old implementation');
  const {hash}=await resourceHash(oldRoot);
  await f.store.update(s=>{s.tasks[0].agentBinding={...waiting.agentBinding,root:oldRoot,hash};});
  await access(waiting.workspace);
  await f.restart();
  await f.executor.run(id,'继续');
  const done=await f.wait(id,'done');
  assert.equal(done.agentBinding.hash,hash);
  assert.equal(done.agentBinding.root,oldRoot);
  assert.equal(done.workspace,waiting.workspace);
  const next=await f.add('success');
  await f.executor.run(next);
  assert.equal((await f.wait(next,'done')).agentBinding.hash,waiting.agentBinding.hash);
});

test('源码能力已更新甚至不可读，完整旧快照预检及恢复仍沿用旧注册表和版本', async t => {
  const inspectedRoots=[];
  const f=await fixture(t,{preflightChecker:async ({engineRoot})=>{
    inspectedRoots.push(engineRoot);
    const {loadCapabilities}=await import('../lib/capabilities.mjs');
    return {ok:true,checks:[],resolved:{capabilities:await loadCapabilities(engineRoot)}};
  }});
  const id=await f.add('wait');
  await f.executor.run(id);
  const waiting=await f.wait(id,'waiting');
  const snapshot=engineSkillRoot(waiting.workspace);
  const installed=await stat(path.join(snapshot,'SKILL.md'));
  await rm(path.join(f.root,'engine/capabilities/registry.json'));
  await writeFile(path.join(f.root,'engine/SKILL.md'),'current source changed');
  await f.restart();
  assert.equal((await f.executor.preflight(id)).ok,true);
  await f.executor.run(id,'继续');
  const done=await f.wait(id,'done');
  assert.equal(done.workspace,waiting.workspace);
  assert.deepEqual(done.capabilityBinding,waiting.capabilityBinding);
  assert.equal(done.executions.length,1);
  assert.deepEqual(inspectedRoots.slice(-2),[snapshot,snapshot]);
  const log=(await f.executor.logStore.read(id)).logs;
  assert.ok(log.some(entry=>entry.stageId==='evidence'&&entry.message.startsWith('调用 OpenCode')));
  assert.ok(installed.mtimeMs>0);
});

for(const change of ['modified','missing']) test('绑定Agent快照'+change+'时拒绝恢复，保留绑定和现场',async t=>{
  const f=await fixture(t),id=await f.add('wait');
  await f.executor.run(id);
  const waiting=await f.wait(id,'waiting');
  if(change==='modified')await writeFile(path.join(waiting.agentBinding.root,'prompts/quality.md'),'tampered');
  else await rm(waiting.agentBinding.root,{recursive:true,force:true});
  await assert.rejects(f.executor.run(id,'继续'),/Agent 快照/);
  const retained=f.store.read().tasks.find(task=>task.id===id);
  assert.equal(retained.errorInfo.code,'version');
  assert.deepEqual(retained.agentBinding,waiting.agentBinding);
  await access(engineSkillRoot(waiting.workspace));
});

test('当前实现未变时，平台重启后校验并复用原工作目录', async (t) => {
  const f = await fixture(t), id = await f.add('wait');
  await f.executor.run(id);
  const old = await f.wait(id, 'waiting');
  const skillEntry=path.join(engineSkillRoot(old.workspace),'SKILL.md');
  const installed=await stat(skillEntry);
  const oldCentral=path.join(f.root,'data/engines/legacy');
  await mkdir(oldCentral,{recursive:true});
  await writeFile(path.join(oldCentral,'SKILL.md'),'unused old central snapshot');
  await f.store.update(s=>{s.tasks[0].engineSnapshot=oldCentral;});
  await f.restart();
  await assert.rejects(access(oldCentral),{code:'ENOENT'});
  assert.equal((await stat(skillEntry)).mtimeMs,installed.mtimeMs);
  assert.equal(f.store.read().tasks[0].engineSnapshot, undefined);
  assert.ok(await readFile(skillEntry, 'utf8'));
  assert.equal((await f.executor.preflight(id)).ok, true);
  await f.executor.run(id, '继续');
  const current = await f.wait(id, 'done');
  assert.equal(current.workspace, old.workspace);
  assert.equal(current.capabilityBinding.engineHash, old.capabilityBinding.engineHash);
  assert.deepEqual(current.agentBinding, old.agentBinding);
});

test('保留的 Skill 被改动时恢复失败，取消或删除可恢复任务会清理副本', async t => {
  const f=await fixture(t), id=await f.add('wait');
  await f.executor.run(id);
  const waiting=await f.wait(id,'waiting');
  const entry=path.join(engineSkillRoot(waiting.workspace),'SKILL.md');
  await writeFile(entry,'tampered');
  await assert.rejects(f.executor.run(id,'继续'),/快照已变化/);
  assert.equal(f.store.read().tasks[0].errorInfo.code,'version');
  assert.equal(await readFile(entry,'utf8'),'tampered');
  await f.executor.cancel(id);
  await assert.rejects(access(engineSkillRoot(waiting.workspace)),{code:'ENOENT'});
  const other=await f.add('invalid');
  await f.executor.run(other);
  const retained=await f.wait(other,'failed');
  await access(engineSkillRoot(retained.workspace));
  await f.executor.remove(other);
  await assert.rejects(access(retained.workspace),{code:'ENOENT'});
});

test('模型改动 Skill 后在结果交接处拒绝推进阶段', async t => {
  const f=await fixture(t), id=await f.add('tamper-skill');
  await f.executor.run(id);
  const failed=await f.wait(id,'failed');
  assert.equal(failed.errorInfo.code,'version');
  assert.equal(failed.stages.find(stage=>stage.id==='quality').status,'failed');
  assert.equal(failed.stages.find(stage=>stage.id==='evidence').status,'pending');
});

test('任务 Skill 副本缺失时拒绝恢复，允许选择当前版本重新执行', async (t) => {
  const f = await fixture(t), id = await f.add('wait');
  await f.executor.run(id);
  const waiting=await f.wait(id, 'waiting');
  await rm(engineSkillRoot(waiting.workspace),{recursive:true});
  await assert.rejects(f.executor.run(id, '继续'), /快照缺失/);
  assert.equal(f.store.read().tasks[0].errorInfo.code, 'version');
  await f.executor.run(id, '继续', { restart: true });
  await f.wait(id, 'done');
});

test('版本快照被改动时阻止继续执行', async (t) => {
  const f = await fixture(t),
    id = await f.add('wait');
  await f.executor.run(id);
  const old = await f.wait(id, 'waiting');
  await writeFile(path.join(engineSkillRoot(old.workspace), 'SKILL.md'), 'tampered');
  await assert.rejects(f.executor.run(id, '继续'), /快照已变化/);
  assert.equal(f.store.read().tasks[0].status, 'waiting');
});

test('任务不创建中央快照，完成后清理任务副本并保留历史绑定', async (t) => {
  const f = await fixture(t),
    first = await f.add('success'),
    second = await f.add('success2');
  await f.executor.run(first);
  await f.wait(first, 'done');
  await f.executor.run(second);
  await f.wait(second, 'done');
  const engines = path.join(f.root, 'data', 'engines'),
    agents = path.join(f.root, 'data', 'agents');
  const dirs = async (dir) => (await readdir(dir).catch(() => [])).filter((n) => /^[a-f0-9]{64}$/.test(n));
  await f.executor.shutdown();
  assert.equal((await dirs(engines)).length, 0);
  assert.equal((await dirs(agents)).length, 1);
  const completed = f.store.read().tasks.find((task) => task.id === first);
  assert.equal(completed.engineSnapshot, undefined);
  assert.ok(completed.capabilityBinding.engineHash);
  assert.ok(completed.executions[0].capabilityBinding.engineHash);
  await f.executor.remove(first);
  assert.equal((await dirs(engines)).length, 0);
  assert.equal((await dirs(agents)).length, 1);
  await f.executor.remove(second);
  assert.deepEqual(await dirs(engines), []);
  assert.deepEqual(await dirs(agents), []);
});

test('源能力更新不改变运行中的任务副本，后续阶段仍使用该副本', async t => {
  let reached, release;
  const entered=new Promise(resolve=>{reached=resolve;});
  const gate=new Promise(resolve=>{release=resolve;});
  const f=await fixture(t,{stageValidator:async ctx=>{
    if(ctx.stage.id==='prepare'){reached();await gate;}
    if(ctx.stage.id==='quality') {
      assert.equal(ctx.engineRoot,engineSkillRoot(ctx.workspace));
      assert.match(await readFile(path.join(ctx.engineRoot,'SKILL.md'),'utf8'),/description: fixture/);
    }
    if(ctx.stage.id==='deliver')return {data:{artifacts:[],result:{summary:'完成'}},outputs:[]};
    return {data:ctx.data,outputs:await checkpointOutputs([ctx.data.evidence],[ctx.workspace,ctx.delivery])};
  }});
  const id=await f.add('isolated');
  await f.executor.run(id);await entered;
  await writeFile(path.join(f.root,'engine/SKILL.md'),'---\nname: harmonyos-feature-engineering\ndescription: updated\n---');
  release();await f.wait(id,'done');
  await assert.rejects(access(path.join(f.root,'data/engines')),{code:'ENOENT'});
});

test('排队期间源能力变化时拒绝启动，不创建旧版本执行副本', async t => {
  const f=await fixture(t),first=await f.add('hang'),second=await f.add('queued-version');
  await f.executor.run(first);
  await f.executor.run(second);
  assert.equal(f.store.read().tasks.find(task=>task.id===second).status,'queued');
  await writeFile(path.join(f.root,'engine/SKILL.md'),'---\nname: harmonyos-feature-engineering\ndescription: updated\n---');
  await f.executor.cancel(first);
  const failed=await f.wait(second,'failed');
  assert.equal(failed.errorInfo.code,'version');
  assert.match(failed.summary,/使用当前版本重新执行/);
  await assert.rejects(access(path.join(f.root,'data/engines')),{code:'ENOENT'});
});
test('网页切换模型不影响排队任务或待回答任务的本轮模型绑定', async (t) => {
  const f = await fixture(t),
    hang = await f.add('hang'),
    next = await f.add('success');
  await f.executor.run(hang);
  await f.executor.run(next);
  const bound = f.store.read().tasks.find((t) => t.id === next).executionConfig.model;
  await f.store.update((s) => {
    s.settings.sdk = '';
  });
  await f.executor.cancel(hang);
  const done = await f.wait(next, 'done');
  assert.equal(done.executionConfig.model, bound);
  const wait = await f.add('wait');
  await f.executor.run(wait);
  await f.wait(wait, 'waiting');
  await f.store.update((s) => {
    s.settings.model = 'provider/newer';
  });
  await f.executor.run(wait, '继续');
  const resumed = await f.wait(wait, 'done');
  assert.equal(resumed.executionConfig.model, 'provider/task');
});

test('审查失败后恢复复用工作目录与已完成阶段，并续接失败阶段会话', async (t) => {
  const f = await fixture(t);
  const id = await f.add('invalid');
  await f.executor.run(id);
  const failed = await f.wait(id, 'failed');
  assert.equal(failed.stages[0].status, 'completed');
  const completedAt = failed.stages[0].endedAt;
  await f.store.update(s => { s.tasks.find(t => t.id === id).name = 'recovered'; });
  await f.executor.run(id);
  const done = await f.wait(id, 'done');
  assert.equal(done.workspace, failed.workspace);
  assert.equal(done.runId, failed.runId);
  assert.equal(done.stages[0].endedAt, completedAt);
  assert.equal(done.executions.length, 1);
});

test('无输出超时与总执行超时分别归类，活动时间可查询', async (t) => {
  const f = await fixture(t, { idleTimeoutMs: 180, timeoutMs: 5000 });
  const id = await f.add('hang');
  await f.executor.run(id);
  const failed = await f.wait(id, 'failed');
  assert.equal(failed.errorInfo.code, 'idle_timeout');
  assert.equal(failed.stages[1].status, 'failed');
});

test('证据报告校验失败会携带具体反馈自动修复，成功后清除阶段错误', async (t) => {
  let attempts = 0;
  const f = await fixture(t, { stageValidator: async (ctx) => {
    if (ctx.stage.id === 'evidence' && ++attempts === 1) {
      const error = new Error('证据报告校验失败：findings[1] 必须提供 internalConflict');
      error.reportValidation = true;
      throw error;
    }
    if (ctx.stage.id === 'deliver') return { data: { artifacts: [], result: { summary: '交付完成' } }, outputs: [] };
    return { data: ctx.data, outputs: await checkpointOutputs([ctx.data.evidence], [ctx.workspace, ctx.delivery]) };
  } });
  const id = await f.add('repair-report');
  await f.executor.run(id);
  const task = await f.wait(id, 'done');
  assert.equal(attempts, 2);
  assert.equal(task.stages.find(s => s.id === 'evidence').error, null);
  const prompt = await readFile(path.join(task.workspace, 'stages/evidence/prompt.txt'), 'utf8');
  assert.match(prompt, /findings\[1\] 必须提供 internalConflict/);
  assert.match(prompt, /不得原样重提/);
  const entries = (await f.executor.logStore.read(id)).logs;
  assert.equal(entries.filter(l => l.message.includes('自动修复')).length, 1);
});

test('证据报告自动修复最多两轮，恢复时仍传递最后的校验失败原因', async (t) => {
  let attempts = 0;
  const f = await fixture(t, { stageValidator: async (ctx) => {
    if (ctx.stage.id === 'evidence') {
      attempts++;
      const error = new Error('证据报告校验失败：两处独立原文证据缺失');
      error.reportValidation = true;
      throw error;
    }
    return { data: ctx.data, outputs: await checkpointOutputs([ctx.data.evidence], [ctx.workspace, ctx.delivery]) };
  } });
  const id = await f.add('repair-limit');
  await f.executor.run(id);
  const failed = await f.wait(id, 'failed');
  assert.equal(attempts, 3);
  assert.equal(failed.stages.find(s => s.id === 'deliver').status, 'pending');
  await f.executor.run(id);
  await f.wait(id, 'failed');
  assert.equal(attempts, 6);
  const prompt = await readFile(path.join(failed.workspace, 'stages/evidence/prompt.txt'), 'utf8');
  assert.match(prompt, /两处独立原文证据缺失/);
});


test('恢复报告校验失败的任务先重验已保存分片，修复有效时不再次调用模型', async (t) => {
  let repaired = false;
  const f = await fixture(t, { stageValidator: async (ctx) => {
    if (ctx.stage.id === 'evidence' && !repaired) {
      const error = new Error('证据报告校验失败：引文锚点不匹配');
      error.reportValidation = true;
      throw error;
    }
    if (ctx.stage.id === 'deliver') return { data: { artifacts: [], result: { summary: '交付完成' } }, outputs: [] };
    return { data: ctx.data, outputs: await checkpointOutputs([ctx.data.evidence], [ctx.workspace, ctx.delivery]) };
  } });
  const id = await f.add('resume-repaired-report');
  await f.executor.run(id);
  await f.wait(id, 'failed');
  const before = (await f.executor.logStore.read(id)).logs.filter(l => l.stageId === 'evidence' && l.message.startsWith('调用 OpenCode')).length;
  repaired = true;
  await f.executor.run(id);
  const completed = await f.wait(id, 'done');
  const entries = (await f.executor.logStore.read(id)).logs;
  assert.equal(entries.filter(l => l.stageId === 'evidence' && l.message.startsWith('调用 OpenCode')).length, before);
  assert.ok(entries.some(l => l.message.startsWith('重新校验已保存的报告与证据')));
  assert.equal(completed.stages.find(s => s.id === 'evidence').error, null);
});

test('特性文档范围由平台按已选清单抓取，不让准备阶段模型缩减为单篇', async t => {
  let f;
  f = await fixture(t, {
    spawnProcess: (executable, args, settings) => ['snapshot-review-feature.mjs','snapshot-url.mjs'].some(file=>args[0]?.endsWith(file))
      ? spawn(executable, args, settings)
      : spawn(process.execPath, [path.join(f.root, 'fake-cli.mjs'), ...args], settings),
    stageValidator: async ctx => {
      if (ctx.stage.id === 'prepare') {
        const selected = JSON.parse(await readFile(path.join(ctx.data.inputPath, 'selected.json'), 'utf8'));
        assert.deepEqual(selected, ['guide', 'practice', 'ux', 'api']);
        if (ctx.task.sourceType !== 'none') {
          assert.ok(ctx.data.supplementPath);
          if (ctx.task.sourceType === 'url')
            assert.equal(await readFile(path.join(ctx.data.supplementPath,'url.txt'),'utf8'),ctx.task.source);
          else assert.equal(await readFile(ctx.data.supplementPath,'utf8'),'# 补充资料');
        }
        return { data: ctx.data, outputs: await checkpointOutputs([path.join(ctx.data.inputPath, 'selected.json')], [ctx.workspace]) };
      }
      if (ctx.stage.id === 'deliver') return { data: { artifacts: [], result: { summary: '完成' } }, outputs: [] };
      return { data: ctx.data, outputs: await checkpointOutputs([ctx.data.evidence], [ctx.workspace, ctx.delivery]) };
    },
  });
  await writeFile(path.join(f.root, 'engine/scripts/snapshot-review-feature.mjs'), `import {mkdir,writeFile} from 'node:fs/promises';import path from 'node:path';
const args=process.argv.slice(2);const directory=args[args.indexOf('--output-dir')+1];await mkdir(directory,{recursive:true});await writeFile(path.join(directory,'selected.json'),JSON.stringify(args[args.indexOf('--sources')+1].split(',')));`);
  await writeFile(path.join(f.root,'engine/scripts/snapshot-url.mjs'),`import {mkdir,writeFile} from 'node:fs/promises';import path from 'node:path';
const args=process.argv.slice(2);const directory=args[args.indexOf('--output-dir')+1];await mkdir(directory,{recursive:true});await writeFile(path.join(directory,'url.txt'),args[0]);`);
  const id = await f.add('scope-list');
  await f.store.update(s => Object.assign(s.tasks.find(task => task.id === id), { sourceType: 'none', source: '', reviewScope: 'feature', reviewDocuments: ['guide', 'practice', 'ux', 'api'] }));
  await f.executor.run(id);
  await f.wait(id, 'done');
  const entries = (await f.executor.logStore.read(id)).logs;
  assert.equal(entries.some(entry => entry.stageId === 'prepare' && entry.message.startsWith('调用 OpenCode')), false);
  assert.ok(entries.some(entry => entry.message.includes('执行脚本：snapshot-review-feature.mjs')));
  for (const sourceType of ['path','url','upload']) {
    const extraId=await f.add('supplement-'+sourceType);
    const source=sourceType==='url'?'https://developer.huawei.com/consumer/cn/doc/extra':path.join(f.root,'extra.md');
    await writeFile(path.join(f.root,'extra.md'),'# 补充资料');
    if(sourceType==='upload') await writeFile(path.join(f.store.directory,'uploads','extra-upload'),'# 补充资料');
    await f.store.update(s=>{
      if(sourceType==='upload')s.uploads.push({id:'extra-upload',name:'extra.md'});
      Object.assign(s.tasks.find(task=>task.id===extraId),{sourceType,source,reviewScope:'feature',
        reviewDocuments:['guide','practice','ux','api'],...(sourceType==='upload'?{uploadId:'extra-upload'}:{})});
    });
    await f.executor.run(extraId);
    const completed=await f.wait(extraId,'done');
    assert.ok(completed.context.prepare.supplementPath);
  }
});

test('质量与证据检查点共用会话与公共审查规则，不注入开发流程', async t => {
  let f;
  const calls = [];
  f = await fixture(t, { spawnProcess: (_executable, args, settings) => {
    calls.push({ args, env: settings.env });
    return spawn(process.execPath, [path.join(f.root, 'fake-cli.mjs'), ...args], settings);
  } });
  const id = await f.add('continuous-review');
  await f.executor.run(id);
  const task = await f.wait(id, 'done');
  const quality = calls.find(call => call.args[1].includes('“质量审查”'));
  const evidence = calls.find(call => call.args[1].includes('“证据核验”'));
  assert.ok(quality && evidence);
  assert.equal(quality.args[quality.args.indexOf('--agent') + 1], 'harmony-review');
  assert.equal(evidence.args[evidence.args.indexOf('--agent') + 1], 'harmony-review');
  assert.equal(quality.args.includes('--session'), false);
  assert.equal(evidence.args[evidence.args.indexOf('--session') + 1], 'session-quality');
  assert.equal(quality.env.OPENCODE_DB, evidence.env.OPENCODE_DB);
  assert.equal(task.reviewSessionId, 'session-quality');
  assert.equal(task.stages.find(stage => stage.id === 'evidence').sessionId, 'session-quality');
  const config = JSON.parse(quality.env.OPENCODE_CONFIG_CONTENT);
  const instruction = config.agent['harmony-review'].prompt;
  assert.match(instruction, /平台自身 skill 的审查规则/);
  assert.doesNotMatch(instruction,/## code-development-validation|同一 Demo 优先/);
  assert.match(instruction, /API 参考/);
  assert.match(instruction, /系统能力/);
  assert.match(instruction, /全部适用主张/);
  assert.match(instruction, /已有 finding 不限制新发现/);
  assert.doesNotMatch(instruction, /setUIContent|动态布局/); // 不向审查 Agent 泄露回归问题答案。
  assert.equal(config.permission.edit[task.context.prepare.evidence], 'deny');
  assert.equal(config.permission.bash['*'], 'deny');
  assert.ok(Object.keys(config.permission.bash).some(key => key.includes('fetch-doc.mjs')));
});

test('等待回答、恢复检查点后仍延续同一完整审查会话', async t => {
  const f = await fixture(t);
  const id = await f.add('wait');
  await f.executor.run(id);
  const waiting = await f.wait(id, 'waiting');
  assert.equal(waiting.reviewSessionId, 'session-quality');
  await f.executor.run(id, '继续核对完整文档');
  const completed = await f.wait(id, 'done');
  assert.equal(completed.reviewSessionId, waiting.reviewSessionId);
  assert.equal(completed.stages.find(stage => stage.id === 'quality').sessionId, waiting.reviewSessionId);
  assert.equal(completed.stages.find(stage => stage.id === 'evidence').sessionId, waiting.reviewSessionId);
});


test('会话 ID 缺失或意外切换时不能声称持续审查已完成', async t => {
  for (const name of ['lost-session', 'changed-session']) {
    const f = await fixture(t);
    const id = await f.add(name);
    await f.executor.run(id);
    const task = await f.wait(id, 'failed');
    assert.match(task.summary, /审查会话未连续保存/);
    assert.equal(task.stages.find(stage => stage.id === 'deliver').status, 'pending');
    if (name === 'changed-session') assert.equal(task.reviewSessionId, 'session-quality');
  }
});

async function developmentFixture(t, failStage = 'verify') {
  let shouldFail = true;
  const f = await fixture(t, {
    preflightChecker: async () => ({ok:true,checks:[]}),
    stageValidator: async ctx => {
      if (shouldFail && ctx.stage.id === failStage) throw new Error('开发阶段临时失败');
      if (ctx.stage.id === 'deliver') return {data:{artifacts:[],result:{summary:'完成'}},outputs:[]};
      const evidence = ctx.data.evidence || path.join(ctx.workspace,'stages',ctx.stage.id,'evidence.json');
      if (!ctx.data.evidence) await writeFile(evidence,JSON.stringify(ctx.data));
      return {data:{...ctx.data,evidence},outputs:await checkpointOutputs([evidence],[ctx.workspace,ctx.delivery])};
    },
  });
  await writeFile(path.join(f.root,'engine/scripts/freeze-snapshot.mjs'),'// fixture: no network');
  const id = await f.add('development-resume');
  await f.store.update(s => { const task=s.tasks.find(t=>t.id===id); task.mode='development';task.target='new';task.scenarios=['DEMO-S002','DEMO-S001'];task.stages=undefined; });
  return {...f,id,get executor(){return f.executor;},restart:f.restart,recover:()=>{shouldFail=false;}};
}

test('自定义场景仍调用模型解析，失效的标准场景在模型调用前拒绝',async t=>{
  const custom=await developmentFixture(t,'criteria');
  await custom.store.update(s=>Object.assign(s.tasks[0],{scenarioSource:'custom',customScenario:'用户自定义效果'}));
  await custom.executor.run(custom.id);
  const customTask=await custom.wait(custom.id,'failed');
  assert.equal(customTask.stages.find(stage=>stage.id==='resolve').sessionId,'session-resolve');
  const invalid=await developmentFixture(t);
  await invalid.store.update(s=>{s.tasks[0].scenarios=['missing'];});
  await assert.rejects(invalid.executor.run(invalid.id),/特性或场景已变更/);
  assert.equal((await invalid.executor.logStore.read(invalid.id)).logs.some(entry=>entry.message.startsWith('调用 OpenCode')),false);
});

test('开发验证失败后复用判据与代码检查点、原工作目录和阶段会话', async t => {
  const f = await developmentFixture(t);
  await f.executor.run(f.id);
  const failed = await f.wait(f.id,'failed');
  assert.deepEqual(failed.context.resolve.scenarioIds,['DEMO-S002','DEMO-S001']);
  assert.equal(failed.stages.find(stage=>stage.id==='resolve').sessionId,undefined);
  assert.equal((await f.executor.logStore.read(f.id)).logs.some(entry=>entry.stageId==='resolve' && entry.message.startsWith('调用 OpenCode')),false);
  assert.deepEqual(failed.stages.map(s=>s.status),['completed','completed','completed','completed','failed','pending']);
  assert.ok(await readFile(path.join(engineSkillRoot(failed.workspace),'SKILL.md'),'utf8'));
  assert.equal(failed.developmentSessionId,'session-criteria');
  for (const stage of failed.stages.filter(stage=>['criteria','implement','verify'].includes(stage.id)))
    assert.equal(stage.sessionId,failed.developmentSessionId);
  const verifySession = failed.stages.find(s=>s.id==='verify').sessionId;
  f.recover();
  await f.executor.run(f.id);
  const done = await f.wait(f.id,'done');
  assert.equal(done.workspace,failed.workspace);
  assert.equal(done.runId,failed.runId);
  assert.equal(done.executions.length,1);
  for(let i=0;i<4;i++) assert.equal(done.stages[i].endedAt,failed.stages[i].endedAt);
  assert.equal(done.stages.find(s=>s.id==='verify').sessionId,verifySession);
  assert.equal(done.developmentSessionId,failed.developmentSessionId);
  assert.deepEqual(done.executionConfig,failed.executionConfig);
  const logs=(await f.executor.logStore.read(f.id)).logs;
  assert.equal(logs.filter(l=>l.message==='开始阶段：判据提取').length,1);
  assert.equal(logs.filter(l=>l.message==='开始阶段：代码实施').length,1);
  assert.equal(logs.filter(l=>l.message==='开始阶段：构建运行').length,2);
});

test('开发会话丢失或意外切换不推进检查点，旧任务可从阶段会话续接',async t=>{
  for(const name of ['lost-development-session','changed-development-session']) {
    const f=await developmentFixture(t);f.recover();
    await f.store.update(s=>{s.tasks[0].name=name;});
    await f.executor.run(f.id);
    const failed=await f.wait(f.id,'failed');
    assert.match(failed.summary,/开发会话未连续保存/);
    assert.equal(failed.developmentSessionId,'session-criteria');
    assert.equal(failed.stages.find(stage=>stage.id==='implement').status,'completed');
    assert.equal(failed.stages.find(stage=>stage.id==='deliver').status,'pending');
  }
  const legacy=await developmentFixture(t);
  await legacy.executor.run(legacy.id);
  const failed=await legacy.wait(legacy.id,'failed');
  await legacy.store.update(s=>{delete s.tasks[0].developmentSessionId;});
  legacy.recover();await legacy.executor.run(legacy.id);
  const done=await legacy.wait(legacy.id,'done');
  assert.equal(done.workspace,failed.workspace);
  assert.equal(done.developmentSessionId,failed.stages.find(stage=>stage.id==='verify').sessionId);
});

test('空 assistant 消息失败后恢复开发任务使用新会话并保留检查点', async t => {
  assert.equal(hasEmptyAssistantMessage("OpenCode 错误：the message at position 64 with role 'assistant' must not be empty"), true);
  assert.equal(hasEmptyAssistantMessage('provider failed'), false);
  const f = await developmentFixture(t);
  await f.executor.run(f.id);
  const failed = await f.wait(f.id, 'failed');
  await f.store.update(s => {
    const stage = s.tasks.find(task => task.id === f.id).stages.find(stage => stage.id === 'verify');
    stage.sessionId = 'poisoned-session';
    stage.error = "OpenCode 错误：the message at position 222 with role 'assistant' must not be empty";
  });
  f.recover();
  await f.executor.run(f.id);
  const done = await f.wait(f.id, 'done');
  assert.equal(done.stages.find(stage => stage.id === 'verify').sessionId, 'session-verify');
  assert.equal(done.workspace, failed.workspace);
  assert.equal(done.runId, failed.runId);
  for (let i = 0; i < 4; i++) assert.equal(done.stages[i].endedAt, failed.stages[i].endedAt);
});

test('开发任务重启后保留失败阶段 Skill 副本，中断状态也可恢复', async t => {
  const f = await developmentFixture(t,'implement');
  await f.executor.run(f.id);
  const failed=await f.wait(f.id,'failed');
  await f.store.update(s=>{s.tasks.find(t=>t.id===f.id).status='running';s.tasks.find(t=>t.id===f.id).stages[3].status='running';});
  await f.restart();
  const interrupted=f.store.read().tasks.find(t=>t.id===f.id);
  assert.equal(interrupted.status,'interrupted');
  assert.ok(await readFile(path.join(engineSkillRoot(interrupted.workspace),'SKILL.md'),'utf8'));
  f.recover();
  await f.executor.run(f.id);
  const done=await f.wait(f.id,'done');
  assert.equal(done.workspace,failed.workspace);
  assert.equal(done.stages[2].endedAt,failed.stages[2].endedAt);
});

test('开发任务恢复拒绝篡改的判据，显式重新执行创建新运行', async t => {
  const f=await developmentFixture(t);
  await f.executor.run(f.id);
  const failed=await f.wait(f.id,'failed');
  await writeFile(failed.stages[2].outputs[0].path,'changed criteria');
  f.recover();
  await assert.rejects(f.executor.run(f.id),/产物已变化/);
  await f.executor.run(f.id,undefined,{restart:true});
  const done=await f.wait(f.id,'done');
  assert.notEqual(done.workspace,failed.workspace);
  assert.equal(done.executions.length,2);
});

test('开发失败任务缺少版本绑定时拒绝恢复，但允许显式重跑', async t => {
  const f=await developmentFixture(t);
  await f.executor.run(f.id);
  await f.wait(f.id,'failed');
  await f.store.update(s=>{delete s.tasks.find(t=>t.id===f.id).capabilityBinding;});
  f.recover();
  await assert.rejects(f.executor.run(f.id),/版本绑定缺失/);
  await f.executor.run(f.id,undefined,{restart:true});
  await f.wait(f.id,'done');
});


test('空 assistant 历史恢复审查质量与证据阶段时换新会话，保留检查点并恢复连续审查', async t => {
  for (const failStage of ['quality', 'evidence']) {
    let failing = true;
    const f = await fixture(t, { stageValidator: async ctx => {
      if (failing && ctx.stage.id === failStage) throw new Error('暂时失败');
      if (ctx.stage.id === 'deliver') return { data: { artifacts: [], result: { summary: '完成' } }, outputs: [] };
      return { data: ctx.data, outputs: await checkpointOutputs([ctx.data.evidence], [ctx.workspace, ctx.delivery]) };
    } });
    const id = await f.add('empty-review-' + failStage);
    await f.executor.run(id);
    const failed = await f.wait(id, 'failed');
    const before = structuredClone(failed.stages.filter(s => s.status === 'completed'));
    const preserved = path.join(failed.workspace, 'work', 'preserved-evidence.json');
    await writeFile(preserved, '{"captured":true}');
    await f.store.update(s => {
      const task = s.tasks.find(task => task.id === id);
      task.reviewSessionId = 'poisoned-session';
      const stage = task.stages.find(stage => stage.id === failStage);
      stage.sessionId = 'poisoned-session';
      stage.error = "OpenCode 错误：the message at position 82 with role 'assistant' must not be empty";
    });
    failing = false;
    await f.executor.run(id);
    const done = await f.wait(id, 'done');
    assert.equal(done.workspace, failed.workspace);
    assert.equal(done.runId, failed.runId);
    assert.equal(done.executions.length, 1);
    assert.equal(done.reviewSessionId, 'session-' + failStage);
    assert.equal(done.stages.find(s => s.id === 'evidence').sessionId, done.reviewSessionId);
    for (const stage of before) assert.deepEqual(done.stages.find(s => s.id === stage.id), stage);
    assert.equal(await readFile(preserved, 'utf8'), '{"captured":true}');
    assert.equal(done.sessionRecoveries.at(-1).sessionId, 'poisoned-session');
    assert.match(await readFile(path.join(done.workspace, 'stages', failStage, 'prompt.txt'), 'utf8'), /会话恢复说明/);
  }
});

test('图片解码失败只重建当前阶段会话，审查和开发均保留前序检查点', async t => {
  for(const stageId of ['quality','verify']) {
    const f=stageId==='verify'?await developmentFixture(t):await fixture(t);
    const id=stageId==='verify'?f.id:await f.add('image-quality');
    if(stageId==='verify') {
      f.recover();
      await f.store.update(s=>{s.tasks.find(task=>task.id===id).name='image-verify';});
    }
    await f.executor.run(id);
    const failed=await f.wait(id,'failed');
    assert.equal(failed.errorInfo.code,'image_input');
    const completed=failed.stages.filter(stage=>stage.status==='completed');
    await f.store.update(s=>{s.tasks.find(task=>task.id===id).name='image-recovered';});
    await f.executor.run(id);
    const done=await f.wait(id,'done');
    assert.equal(done.workspace,failed.workspace);
    assert.equal(done.delivery,failed.delivery);
    assert.equal(done.executions.length,1);
    assert.equal(done.sessionRecoveries.at(-1).reason,'image_input');
    for(const stage of completed)assert.deepEqual(done.stages.find(item=>item.id===stage.id),stage);
    const stageDirectory=path.join(done.workspace,'stages',stageId);
    assert.equal(await readFile(path.join(stageDirectory,'partial-image-evidence.txt'),'utf8'),'preserve image evidence');
    assert.match(await readFile(path.join(stageDirectory,'prompt.txt'),'utf8'),/不重复发送损坏附件/);
  }
});

test('运行中空 assistant 消息自动换新会话，审查与开发均保留已落盘证据并完成当前阶段',async t=>{
  for(const stageId of ['quality','evidence','verify']){
    const f=stageId==='verify'?await developmentFixture(t):await fixture(t);
    const id=stageId==='verify'?f.id:await f.add('empty-auto-'+stageId);
    if(stageId==='verify'){
      f.recover();
      await f.store.update(s=>{s.tasks.find(task=>task.id===id).name='empty-auto-verify';});
    }
    await f.executor.run(id);
    const done=await f.wait(id,'done');
    const stageDir=path.join(done.workspace,'stages',stageId);
    const attempts=JSON.parse(await readFile(path.join(stageDir,'empty-attempt.json'),'utf8'));
    assert.equal(attempts.count,2);
    assert.equal(attempts.resumed,false,'恢复调用不能再携带已污染会话');
    assert.equal(await readFile(path.join(stageDir,'partial-evidence.txt'),'utf8'),'preserve this evidence');
    assert.equal(done.sessionRecoveries.length,1);
    assert.equal(done.sessionRecoveries[0].automatic,true);
    assert.equal(done.sessionRecoveries[0].sessionId,'poisoned-session');
    assert.equal(done.executions.length,1);
    assert.ok(done.stages.every(stage=>stage.status==='completed'));
    if(stageId!=='verify')assert.equal(done.reviewSessionId,'session-'+stageId);
    assert.match(await readFile(path.join(stageDir,'prompt.txt'),'utf8'),/会话恢复说明/);
  }
});

test('空 assistant 消息自动恢复仅一次，再次发生保留失败现场且不无限重试',async t=>{
  const f=await fixture(t),id=await f.add('empty-always');
  await f.executor.run(id);
  const failed=await f.wait(id,'failed');
  const marker=path.join(failed.workspace,'stages','quality','empty-attempt.json');
  assert.equal(JSON.parse(await readFile(marker,'utf8')).count,2);
  assert.equal(failed.sessionRecoveries.length,1);
  assert.match(failed.summary,/must not be empty/);
  assert.equal(failed.stages.find(stage=>stage.id==='prepare').status,'completed');
  assert.equal(failed.stages.find(stage=>stage.id==='evidence').status,'pending');
});

for (const [name,repairable,failures,expected] of [
  ['编译修复后通过',true,1,2],['编译持续失败',true,9,3],['环境失败后由模型判断',false,1,2],
]) test('实施真实编译：'+name,async t=>{
  let attempts=0;
  const f=await fixture(t,{preflightChecker:async()=>({ok:true,checks:[]}),stageValidator:async ctx=>{
    if(ctx.stage.id==='implement'){
      attempts++;
      if (!repairable && attempts > 1) {
        const permissions=JSON.parse(await readFile(path.join(ctx.workspace,'stages/implement/permission-snapshot.json'),'utf8'));
        for(const name of ['validate-implementation.mjs','validate-demo-source.mjs'])
          assert.ok(Object.entries(permissions.bash).some(([command,action])=>command.includes('/scripts/'+name)&&action==='allow'));
        assert.equal(permissions.bash['*'],'deny');
        assert.equal(Object.keys(permissions.bash).some(command=>command.includes('verify-development.mjs')),false);
      }
      if(attempts<=failures){const error=new Error('真实编译失败 fixture');error.implementationCompile=repairable;throw error;}
    }
    if(ctx.stage.id==='deliver')return {data:{artifacts:[],result:{summary:'完成'}},outputs:[]};
    const evidence=ctx.data.evidence||path.join(ctx.workspace,'stages',ctx.stage.id,'evidence.json');
    if(!ctx.data.evidence)await writeFile(evidence,JSON.stringify(ctx.data));
    return {data:{...ctx.data,evidence},outputs:await checkpointOutputs([evidence],[ctx.workspace,ctx.delivery])};
  }});
  await writeFile(path.join(f.root,'engine/scripts/freeze-snapshot.mjs'),'// fixture');
  const id=await f.add('compile-gate');
  await f.store.update(s=>Object.assign(s.tasks.find(task=>task.id===id),{mode:'development',target:'new',scenarios:['DEMO-S001'],stages:undefined}));
  await f.executor.run(id);
  const task=await f.wait(id,failures===1?'done':'failed');
  assert.equal(attempts,expected);
  if(task.status==='failed'){
    assert.equal(task.stages.find(stage=>stage.id==='implement').status,'failed');
    assert.notEqual(task.stages.find(stage=>stage.id==='verify').status,'completed');
    const entries=(await f.executor.logStore.read(id)).logs;
    assert.equal(entries.some(entry=>entry.stageId==='verify'&&entry.message.startsWith('调用 OpenCode')),false);
  }
});


test('签名准备跨重启保留占用，放弃后自动唤醒同工程排队任务', async t => {
  const f = await fixture(t), project = path.join(f.root,'business');
  await mkdir(project);
  await writeFile(path.join(project,'build-profile.json5'), '{app:{products:[{name:"default"}],signingConfigs:[]}}');
  const owner = await f.add('signing-owner'), queued = await f.add('success');
  await f.store.update(s => {
    s.settings.concurrency = '2';
    for (const task of s.tasks) { task.target = 'existing'; task.project = project; }
    s.tasks.find(task => task.id === owner).mode = 'development';
  });
  const service = createVerificationPreparation({store:f.store, dataRoot:path.join(f.root,'data'), onReleased:() => f.executor.reschedule()});
  await service.createSigningWorkspace(owner);
  await assert.rejects(f.executor.run(owner), /先保存验证设置或放弃签名准备/);
  await f.executor.run(queued);
  assert.equal(f.store.read().tasks.find(task => task.id === queued).status, 'queued');
  await f.restart();
  assert.ok(f.store.read().tasks.find(task => task.id === owner).signingPreparation);
  await f.executor.run(queued);
  assert.equal(f.store.read().tasks.find(task => task.id === queued).status, 'queued');
  await service.abandonSigning(owner);
  await f.wait(queued, 'done');
});

test('验证设置保存期间工程任务只能排队，保存后自动启动；执行期间拒绝其他签名操作', async t => {
  const f = await fixture(t), project = path.join(f.root,'business');
  await mkdir(project);
  await writeFile(path.join(project,'build-profile.json5'), '{app:{products:[{name:"default"}],signingConfigs:[]}}');
  const owner = await f.add('settings-owner'), queued = await f.add('hang');
  await f.store.update(s => {
    s.settings.concurrency = '2';
    for (const task of s.tasks) {task.target = 'existing'; task.project = project;}
    s.tasks.find(task => task.id === owner).mode = 'development';
  });
  let enter, release;
  const entered = new Promise(resolve => {enter = resolve;});
  const gate = new Promise(resolve => {release = resolve;});
  t.after(() => release());
  const service = createVerificationPreparation({store:f.store, dataRoot:path.join(f.root,'data'),
    onReleased:() => f.executor.reschedule(), environmentInspector:async () => {enter(); await gate; return {ok:true};}});
  const saving = service.save(owner, {kind:'build-only'});
  await entered;
  await assert.rejects(f.executor.cancel(owner), /正在保存/);
  await assert.rejects(f.executor.remove(owner), /正在保存/);
  await f.executor.run(queued);
  assert.equal(f.store.read().tasks.find(task => task.id === queued).status, 'queued');
  release();
  await saving;
  await f.wait(queued, 'running');
  await assert.rejects(service.createSigningWorkspace(owner), error => error.status === 409 && error.message.includes(queued));
  await assert.rejects(service.save(owner, {kind:'build-only'}), error => error.status === 409 && error.message.includes(queued));
  await f.executor.cancel(queued);
  await f.wait(queued, 'cancelled');
  await service.createSigningWorkspace(owner);
});

test('取消或删除签名准备任务释放工程并调度等待任务', async t => {
  for (const action of ['cancel','remove']) {
    const f = await fixture(t), project = path.join(f.root,'business');
    await mkdir(project);
    await writeFile(path.join(project,'build-profile.json5'), '{app:{products:[{name:"default"}],signingConfigs:[]}}');
    const owner = await f.add('signing-owner'), queued = await f.add('success');
    await f.store.update(s => {
      s.settings.concurrency = '2';
      for (const task of s.tasks) {task.target = 'existing'; task.project = project;}
      s.tasks.find(task => task.id === owner).mode = 'development';
    });
    const service = createVerificationPreparation({store:f.store,dataRoot:path.join(f.root,'data')});
    await service.createSigningWorkspace(owner);
    await f.executor.run(queued);
    assert.equal(f.store.read().tasks.find(task => task.id === queued).status, 'queued');
    await f.executor[action](owner);
    await f.wait(queued, 'done');
    assert.equal(f.store.read().tasks.find(task => task.id === owner)?.signingPreparation, undefined);
  }
});


test('排队和重启恢复沿用已检查环境，新一轮才使用修改后的全局设置', async t => {
  const inspected = [];
  const f = await fixture(t, {preflightChecker:async ({settings}) => {
    inspected.push(structuredClone(settings));
    const binding = settings.buildEnvironment || {schemaVersion:1,sdk:settings.sdk,studio:settings.studio,clt:'',javaHome:'/fixture/java',
      tools:{node:'/fixture/node',ohpm:'/fixture/ohpm',hvigor:'/fixture/hvigor'}};
    return {ok:true,checks:[],resolved:{buildEnvironment:binding}};
  }});
  const before = {sdk:'/fixture/sdk-A',studio:'/fixture/Studio-A'}, after = {sdk:'/fixture/sdk-B',studio:'/fixture/Studio-B'};
  await f.store.update(s => Object.assign(s.settings,before));
  const blocker = await f.add('hang'), id = await f.add('wait');
  await f.executor.run(blocker);
  await f.executor.run(id);
  assert.equal(f.store.read().tasks.find(task => task.id === id).status,'queued');
  await f.store.update(s => Object.assign(s.settings,after));
  await f.executor.preflight(id);
  assert.equal(inspected.at(-1).sdk,before.sdk);
  await f.executor.cancel(blocker);
  const waiting = await f.wait(id,'waiting');
  const readEnvironment = async task => JSON.parse(await readFile(path.join(task.workspace,'stages/quality/environment.json'),'utf8'));
  assert.equal((await readEnvironment(waiting)).sdk,before.sdk);
  const persisted = JSON.parse(await readFile(path.join(f.store.directory,'state.json'),'utf8')).tasks.find(task => task.id === id);
  assert.equal(persisted.executionConfig.buildEnvironment.sdk,before.sdk);
  await f.restart();
  await f.executor.run(id,'继续');
  const done = await f.wait(id,'done');
  assert.equal(inspected.at(-1).sdk,before.sdk);
  assert.equal((await readEnvironment(done)).sdk,before.sdk);
  const current = await f.add('new-environment');
  await f.executor.run(current);
  const latest = await f.wait(current,'done');
  assert.equal((await readEnvironment(latest)).sdk,after.sdk);
});


test('恢复预检期间验证设置被保存时拒绝旧结果入队，不覆盖新环境绑定', async t => {
  let enter, release;
  const entered = new Promise(resolve => {enter=resolve;});
  const gate = new Promise(resolve => {release=resolve;});
  t.after(() => release());
  const f = await fixture(t,{preflightChecker:async ({task}) => {
    if (task.status === 'waiting') {enter();await gate;}
    return {ok:true,checks:[]};
  }});
  const id = await f.add('wait');
  await f.executor.run(id);
  await f.wait(id,'waiting');
  const resumed = f.executor.run(id,'继续');
  await entered;
  await f.store.update(s => {
    const task = s.tasks.find(item => item.id === id);
    task.executionConfig.sdk='/new-confirmed-sdk';
    task.verificationPreparation={kind:'build-only',environment:{ok:true},confirmedAt:new Date().toISOString()};
  });
  release();
  await assert.rejects(resumed,error => error.status === 409 && /预检期间发生变化/.test(error.message));
  const task = f.store.read().tasks.find(item => item.id === id);
  assert.equal(task.executionConfig.sdk,'/new-confirmed-sdk');
  assert.equal(task.status,'waiting');
});


test('模型判断异常无法安全处理时保留检查点并等待用户',async t=>{
  const f=await fixture(t);const id=await f.add('diagnose-wait');await f.executor.run(id);
  const task=await f.wait(id,'waiting');
  assert.match(task.summary,/无法安全确认/);assert.deepEqual(task.questions,['请确认设备状态']);
  assert.equal(await readFile(path.join(task.workspace,'stages/quality/diagnose-count'),'utf8'),'2');
  const recoveryFile=(await readdir(path.join(task.workspace,'stages/quality'))).find(name=>/^recovery-1-.*-result\.json$/.test(name));
  const original=JSON.parse(await readFile(path.join(task.workspace,'stages/quality',recoveryFile),'utf8'));
  assert.equal(original.status,'failed');
  const prompt=await readFile(path.join(task.workspace,'stages/quality/prompt.txt'),'utf8');
  assert.match(prompt,/上次执行发生异常/);assert.match(prompt,/禁止盲目重放/);
  assert.equal(task.stages.find(stage=>stage.id==='prepare').status,'completed');
  assert.ok((await f.executor.logStore.read(id)).logs.some(item=>item.message.includes('交由模型判断')));
});

test('通用异常判断最多两轮，复验仍失败时停止并保留原因',async t=>{
  let validations=0;
  const f=await fixture(t,{stageValidator:async ctx=>{
    if(ctx.stage.id==='quality'){validations++;throw new Error('临时异常仍未解决');}
    return {data:ctx.data,outputs:await checkpointOutputs([ctx.data.evidence],[ctx.workspace,ctx.delivery])};
  }});
  const id=await f.add('diagnose-limit');await f.executor.run(id);
  const task=await f.wait(id,'failed');
  assert.equal(validations,3);assert.match(task.summary,/临时异常仍未解决/);
  const entries=(await f.executor.logStore.read(id)).logs;
  assert.equal(entries.filter(item=>item.message.includes('交由模型判断')).length,2);
});


test('运行中图片解码错误自动隔离旧会话，保留资料和检查点',async t=>{
  for(const stageId of ['quality','verify']) {
    const f=stageId==='verify'?await developmentFixture(t):await fixture(t);
    const id=stageId==='verify'?f.id:await f.add('image-auto-'+stageId);
    if(stageId==='verify'){f.recover();await f.store.update(s=>{s.tasks.find(task=>task.id===id).name='image-auto-verify';});}
    await f.executor.run(id);const task=await f.wait(id,'done');
    const dir=path.join(task.workspace,'stages',stageId);
    const attempts=JSON.parse(await readFile(path.join(dir,'image-attempt.json'),'utf8'));
    assert.equal(attempts.count,2);assert.equal(attempts.resumed,false);
    assert.equal(await readFile(path.join(dir,'partial-image-evidence.txt'),'utf8'),'preserve image evidence');
    const archived=(await readdir(dir)).find(name=>/^image-recovery-.*-result\.json$/.test(name));
    assert.equal(await readFile(path.join(dir,archived),'utf8'),'unfinished result');
    assert.equal(task.sessionRecoveries.at(-1).reason,'image_input');assert.equal(task.sessionRecoveries.at(-1).automatic,true);
    assert.equal(task.sessionRecoveries.at(-1).sessionId,'image-poisoned-session');
    assert.match(await readFile(path.join(dir,'prompt.txt'),'utf8'),/不重复发送损坏附件/);
  }
});

test('持续图片解码错误仅隔离一次，随后停止并保留错误',async t=>{
  const f=await fixture(t),id=await f.add('image-always');await f.executor.run(id);
  const task=await f.wait(id,'failed');
  const attempts=JSON.parse(await readFile(path.join(task.workspace,'stages/quality/image-attempt.json'),'utf8'));
  assert.equal(attempts.count,2);assert.equal(task.errorInfo.code,'image_input');
  assert.equal(task.sessionRecoveries.length,1);assert.equal(task.stages.find(s=>s.id==='prepare').status,'completed');
});


test('图片有效且接口临时失败时原会话只读重试一次',async t=>{
  const f=await fixture(t),id=await f.add('image-transient');await f.executor.run(id);const task=await f.wait(id,'done');
  const marker=JSON.parse(await readFile(path.join(task.workspace,'stages/quality/image-condition.json'),'utf8'));
  assert.equal(marker.count,2);assert.equal(marker.resumed,true);assert.equal(marker.session,'image-condition-session');
  assert.equal(task.sessionRecoveries?.length||0,0);
  assert.ok((await f.executor.logStore.read(id)).logs.some(item=>item.message.includes('原会话重试一次')));
});
test('明确损坏的图片被禁止读取，换会话并标记待核',async t=>{
  const f=await fixture(t),id=await f.add('image-invalid-explicit');await f.executor.run(id);const task=await f.wait(id,'done');
  const marker=JSON.parse(await readFile(path.join(task.workspace,'stages/quality/image-condition.json'),'utf8'));
  assert.equal(marker.count,2);assert.equal(marker.resumed,false);
  const prompt=await readFile(path.join(task.workspace,'stages/quality/prompt.txt'),'utf8');
  assert.match(prompt,/禁止读取或发送/);assert.match(prompt,/标记为待核/);
  assert.equal(task.sessionRecoveries.at(-1).reason,'image_input');
});


test('原会话临时重试仍失败时隔离会话并且不反复重试',async t=>{
  const f=await fixture(t),id=await f.add('image-transient-twice');await f.executor.run(id);const task=await f.wait(id,'done');
  const marker=JSON.parse(await readFile(path.join(task.workspace,'stages/quality/image-condition.json'),'utf8'));
  assert.equal(marker.count,3);assert.equal(marker.resumed,false);
  assert.equal(task.sessionRecoveries.length,1);assert.equal(task.sessionRecoveries[0].reason,'image_input');
  const entries=(await f.executor.logStore.read(id)).logs;
  assert.equal(entries.filter(item=>item.message.includes('原会话重试一次')).length,1);
});


test('原会话重试返回未关联图片的异常也隔离旧会话',async t=>{
  const f=await fixture(t),id=await f.add('image-transient-then-unknown');await f.executor.run(id);const task=await f.wait(id,'done');
  const marker=JSON.parse(await readFile(path.join(task.workspace,'stages/quality/image-condition.json'),'utf8'));
  assert.equal(marker.count,3);assert.equal(marker.resumed,false);
  assert.equal(task.sessionRecoveries.length,1);assert.equal(task.sessionRecoveries[0].reason,'image_input');
});

test('自动接入AI批次与任务共享并发名额，取消排队不执行，释放后恢复任务调度', async t => {
  const f = await fixture(t);
  let release, admitted;
  const holding = new Promise(resolve => release = resolve);
  const started = new Promise(resolve => admitted = resolve);
  const first = f.executor.withExecutionSlot(async () => { admitted(); await holding; });
  await started;
  const id = await f.add('shared-slot'); await f.executor.run(id);
  assert.equal(f.store.read().tasks.find(task => task.id === id).status, 'queued');
  const controller = new AbortController(); let executed = false;
  const cancelled = f.executor.withExecutionSlot(async () => { executed = true; }, { signal: controller.signal });
  const rejected = assert.rejects(cancelled, /取消/); controller.abort(); await rejected;
  assert.equal(executed, false);
  release(); await first;
  await f.wait(id, 'done');
  assert.equal(executed, false);
});

test('共享执行名额遵守动态并发上限，关停取消排队且等待运行批次退出', async t => {
  const f = await fixture(t);
  let release, admitted;
  const holding = new Promise(resolve => release = resolve);
  const started = new Promise(resolve => admitted = resolve);
  const first = f.executor.withExecutionSlot(async signal => {
    admitted(); await new Promise(resolve => signal.addEventListener('abort', resolve, { once:true })); await holding;
  });
  await started;
  let secondStarted = false;
  const second = f.executor.withExecutionSlot(async () => { secondStarted = true; });
  const rejected = assert.rejects(second, /停止/);
  let stopped = false; const stop = f.executor.shutdown().then(() => stopped = true);
  await rejected; assert.equal(secondStarted, false); assert.equal(stopped, false);
  release(); await Promise.all([first, stop]); assert.equal(stopped, true);
});


test('已移除的验证升级模式不能静默恢复，显式重新执行清除旧运行绑定',async t=>{
  const f=await developmentFixture(t);
  await f.executor.run(f.id);
  await f.wait(f.id,'failed');
  await f.store.update(s=>{s.tasks.find(task=>task.id===f.id).verificationRuntime={root:'/legacy-runtime',hash:'legacy'};});
  await assert.rejects(f.executor.run(f.id),/已移除的验证引擎升级模式/);
  const oldWorkspace=f.store.read().tasks.find(task=>task.id===f.id).workspace;
  f.recover();
  await f.executor.run(f.id,undefined,{restart:true});
  const done=await f.wait(f.id,'done');
  assert.equal(done.verificationRuntime,undefined);
  assert.notEqual(done.workspace,oldWorkspace);
});
