import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp, mkdir, writeFile, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createExecutor} from '../lib/executor.mjs';
import {createStore} from '../lib/store.mjs';
import {checkpointOutputs} from '../lib/workflow.mjs';
import {loadCapabilities} from '../lib/capabilities.mjs';

async function fixture(t, concurrency = 2, hang = false, empty = '') {
  const root = await mkdtemp(path.join(tmpdir(), 'group-executor-'));
  const dataRoot = path.join(root, 'data'), source = path.join(root, 'source');
  await mkdir(source);
  const documents = [];
  for (let index = 0; index < 12; index++) {
    const contentMarkdown = '# 指南\n\n' + index, sourcePath = path.join(source, `${index}.md`);
    await writeFile(sourcePath, contentMarkdown);
    documents.push({id: 'D' + index, title: '指南', sourcePath, contentMarkdown,
      sha256: createHash('sha256').update(contentMarkdown).digest('hex')});
  }
  const fake = path.join(root, 'fake.mjs'), events = path.join(root, 'events.jsonl');
  await writeFile(events, '');
  await writeFile(fake, `import {readFile,writeFile,appendFile,realpath} from 'node:fs/promises';import path from 'node:path';
const prompt=process.argv[3], config=JSON.parse(process.env.OPENCODE_CONFIG_CONTENT);
const record=event=>appendFile(process.env.REVIEW_TEST_EVENTS,JSON.stringify(event)+'\\n');
if(prompt.startsWith('平台审查单元')){
  const input=prompt.match(/先读取 (.*context.json)，/)[1], context=JSON.parse(await readFile(input,'utf8'));
  const job=context.job;
  if(config.permission.edit['*']!=='deny'||config.permission.task!=='deny'||config.permission.webfetch!=='deny')throw new Error('worker isolation lost');
  if(await realpath(path.dirname(process.env.OPENCODE_DB))!==await realpath(path.dirname(input)))throw new Error('worker database is shared');
  await record({job:job.id,phase:'start',input,database:process.env.OPENCODE_DB});
  process.stdout.write(JSON.stringify({type:'text',sessionID:'worker-'+job.id,part:{text:'本组正在读取'}})+'\\n');
  if(process.env.REVIEW_TEST_EMPTY && job.id==='G02' && (process.env.REVIEW_TEST_EMPTY==='always' || !process.env.OPENCODE_DB.includes('recovery-'))){
    await writeFile(context.output.recordsPath,JSON.stringify({kind:'findings',value:{id:'SAVED-1',title:'中断前已保存发现',severity:'Low'}}));
    await writeFile(context.output.resultPath,JSON.stringify({status:'completed',summary:'不能复用此旧状态'}));
    process.stdout.write(JSON.stringify({type:'error',error:{message:"the message at position 23 with role 'assistant' must not be empty"}})+'\\n');process.exit(0);
  }
  if(process.env.REVIEW_TEST_HANG==='yes'&&job.role!=='plan'){setInterval(()=>{},10000);}
  else{
    await new Promise(resolve=>setTimeout(resolve,100));
    const records=job.role==='plan'?[{kind:'metadata',value:{groupPlan:{rationale:'根据篇幅与关联独立规划',groups:[0,1,2].map(index=>({topic:'主题'+index,reason:'本组关联内容集中读取',documentIds:job.documentIds.filter((_,position)=>position%3===index)}))}}}]:job.documentIds.map(id=>({kind:'documentReviews',value:{id,status:'reviewed',note:'已完整读取'}}));
    if(process.env.OPENCODE_DB.includes('recovery-')){
      const old=await readFile(context.output.recordsPath,'utf8');
      records.push(...old.split('\\n').filter(Boolean).map(line=>JSON.parse(line)).filter(item=>item.kind==='findings'));
      if(process.argv.includes('--session'))throw new Error('recovery reused old session');
    }
    await writeFile(context.output.recordsPath,records.map(item=>JSON.stringify(item)).join('\\n'));
    await writeFile(context.output.resultPath,JSON.stringify({status:'completed',summary:'本组实际完成'}));
    await record({job:job.id,phase:'end',input});
  }
}else{
  const task=JSON.parse(prompt.split('任务 JSON：\\n')[1].split('\\n本轮工作目录：')[0]);
  const file=prompt.match(/在 (.*\\/result.json) 写入严格 JSON/)[1],stageId=path.basename(path.dirname(file));
  const sessionIndex=process.argv.indexOf('--session'),sessionID=sessionIndex>=0?process.argv[sessionIndex+1]:'main-'+task.id;
  process.stdout.write(JSON.stringify({type:'text',sessionID,part:{text:'主审 '+stageId}})+'\\n');
  const recordsPath=path.join(path.dirname(file),'records.jsonl');
  await writeFile(recordsPath,JSON.stringify({kind:'metadata',value:{verdict:{summary:'fixture'}}}));
  await writeFile(file,JSON.stringify({stageId,status:'completed',summary:'阶段完成',data:{recordsPath}}));
}
`);
  const store = await createStore(dataRoot);
  await store.update(state => {state.settings.concurrency = String(concurrency); state.settings.output = path.join(root, 'outputs');});
  let running = 0, maximum = 0;
  const capabilities = await loadCapabilities(path.resolve('engine'));
  const executor = await createExecutor({store, dataRoot, engineRoot: path.resolve('engine'), resolveExecutable: async () => process.execPath,
    preflightChecker: async () => ({ok: true, checks: [], resolved: {capabilities}}),
    spawnProcess: (_executable, args, options) => {
      const child = spawn(process.execPath, [fake, ...args], {...options,
        env: {...options.env, REVIEW_TEST_EVENTS: events, REVIEW_TEST_HANG: hang ? 'yes' : 'no',REVIEW_TEST_EMPTY:empty}});
      running++; maximum = Math.max(maximum, running); child.once('close', () => running--);
      return child;
    },
    stageValidator: async ctx => {
      if (ctx.stage.id === 'prepare') {
        const preflightPath = path.join(ctx.workspace, 'work/preflight.json');
        await writeFile(preflightPath, JSON.stringify({reviewGroupingVersion: '2.0', documents, preflightCandidates: []}));
        return {data: {...ctx.data, preflightPath}, outputs: await checkpointOutputs([preflightPath], [ctx.workspace])};
      }
      if (ctx.stage.id === 'deliver') return {data: {artifacts: [], result: {summary: '已交付'}}, outputs: []};
      const files = [ctx.data.recordsPath];
      if (ctx.data.reviewGroupsPath) {
        const aggregate = JSON.parse(await readFile(ctx.data.reviewGroupsPath, 'utf8'));
        files.push(ctx.data.reviewGroupsPath, aggregate.ledgerPath, ...aggregate.groups.map(group => group.path));
      }
      return {data: {...ctx.data, [ctx.stage.id === 'quality' ? 'draftPath' : 'reportPath']: ctx.data.recordsPath},
        outputs: await checkpointOutputs(files, [ctx.workspace])};
    }});
  t.after(async () => {await executor.shutdown(); await store.close(); await rm(root, {recursive: true, force: true});});
  async function add(id) {
    await store.update(state => state.tasks.push({id, name: id, mode: 'review', goal: 'review', feature: 'float-view', scenarios: [],
      sourceType: 'path', source, reviewScope: 'provided', status: 'pending', model: 'provider/test', artifacts: []}));
  }
  async function waitFor(predicate) {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const state = store.read();
      if (predicate(state)) return state;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('等待状态超时：' + JSON.stringify(store.read().tasks.map(task => ({id: task.id, status: task.status, error: task.summary}))));
  }
  const readEvents = async () => (await readFile(events, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  async function waitEvents(predicate) {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (predicate(await readEvents())) return;
      await new Promise(resolve => setTimeout(resolve, 15));
    }
    throw new Error('等待组内进程超时：' + JSON.stringify(store.read().tasks));
  }
  return {root, executor, store, add, waitFor, readEvents, waitEvents, get maximum() {return maximum;}, get running() {return running;}};
}

test('真实分组进程与其他任务共享名额，主审会话不被组内会话覆盖', async t => {
  const f = await fixture(t);
  await f.add('HE-one'); await f.add('HE-two');
  await f.executor.run('HE-one'); await f.executor.run('HE-two');
  const state = await f.waitFor(state => state.tasks.every(task => task.status === 'done') && f.running === 0);
  assert.ok(f.maximum <= 2, '实际模型子进程不能超过平台并发上限');
  const starts = (await f.readEvents()).filter(event => event.phase === 'start');
  assert.equal(new Set(starts.map(event => event.database)).size, starts.length, '每组每次尝试独立数据库');
  for (const task of state.tasks) {
    assert.equal(task.reviewSessionId, 'main-' + task.id);
    assert.ok(task.context.quality.reviewGroupsPath);
    const aggregate = JSON.parse(await readFile(task.context.quality.reviewGroupsPath, 'utf8'));
    assert.ok(aggregate.groups.some(group => group.id === 'CROSS'));
    assert.equal(aggregate.sdkIndex.status, 'unavailable');
  }
});

test('分组期间请求暂停保留完成组，恢复只续做未完成组', async t => {
  const f = await fixture(t, 1); await f.add('HE-pause');
  await f.executor.run('HE-pause');
  await f.waitEvents(events => events.some(event => event.phase === 'start' && event.job === 'G01'));
  await f.executor.pause('HE-pause');
  await f.waitFor(state => state.tasks[0].status === 'paused' && !f.executor.activity('HE-pause'));
  await f.executor.run('HE-pause');
  await f.waitFor(state => state.tasks[0].status === 'done' && f.running === 0);
  const events = await f.readEvents();
  assert.equal(events.filter(event => event.job === 'G01' && event.phase === 'start').length, 1);
});

test('取消终止全部组内子进程，未完成组不会被登记完成', async t => {
  const f = await fixture(t, 2, true); await f.add('HE-cancel');
  await f.executor.run('HE-cancel');
  await f.waitEvents(events => events.filter(event => event.phase === 'start' && event.job !== 'PLAN').length >= 2);
  await f.executor.cancel('HE-cancel');
  const state = await f.waitFor(state => state.tasks[0].status === 'cancelled' && f.running === 0);
  assert.equal(state.tasks[0].stages.find(stage => stage.id === 'quality').status, 'cancelled');
  assert.equal((await f.readEvents()).filter(event => event.phase === 'end' && event.job !== 'PLAN').length, 0);
});

test('组内空消息仅新建会话恢复一次，保留落盘发现且其他组不重做',async t=>{
 const f=await fixture(t,1,false,'once');await f.add('HE-empty');await f.executor.run('HE-empty');
 const state=await f.waitFor(s=>s.tasks[0].status==='done' && f.running===0);
 const events=await f.readEvents(),starts=events.filter(x=>x.phase==='start');
 assert.equal(starts.filter(x=>x.job==='G01').length,1);
 const retries=starts.filter(x=>x.job==='G02');assert.equal(retries.length,2);
 assert.notEqual(retries[0].database,retries[1].database);
 assert.equal(starts.filter(x=>x.job==='G03').length,1);
 const aggregate=JSON.parse(await readFile(state.tasks[0].context.quality.reviewGroupsPath,'utf8'));
 assert.ok(aggregate.candidateRefs.includes('G02/SAVED-1'));
 const logs=(await f.executor.logStore.read('HE-empty')).logs;
 assert.equal(logs.filter(x=>x.message.includes('隔离本组会话并自动恢复')).length,1);
});

test('组内再次出现空消息即失败，无限重试被禁止，已完成组复用',async t=>{
 const f=await fixture(t,1,false,'always');await f.add('HE-empty-always');await f.executor.run('HE-empty-always');
 const state=await f.waitFor(s=>s.tasks[0].status==='failed' && f.running===0);
 assert.match(state.tasks[0].summary,/must not be empty/);
 const starts=(await f.readEvents()).filter(x=>x.phase==='start');
 assert.equal(starts.filter(x=>x.job==='G02').length,2);
 assert.equal(starts.filter(x=>x.job==='G01').length,1);
});
