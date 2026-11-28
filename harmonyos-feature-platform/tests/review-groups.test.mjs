import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, rm, realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {validateReviewGroupPlan, indexReviewSDK, verifyReviewSDK, runReviewGroups, checkGroupDispositions, resolveSDKReview} from '../engine/scripts/lib/review-groups.mjs';
import {buildOpenCodeCommand} from '../lib/backends/opencode.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const unavailable = {status: 'unavailable', reason: '未配置 SDK', files: [], metadata: []};
const identity = {engineHash: 'fixture', agentHash: 'fixture', model: 'provider/model'};
function modelPlan(ids, count = Math.ceil(ids.length / 5)) {
  return {rationale: '测试模型根据篇幅与主题选择组数', groups: Array.from({length: count}, (_, index) => ({topic: '主题' + index, reason: '相近文档集中阅读，跨组关系由独立复核检查', documentIds: ids.filter((_, position) => position % count === index)}))};
}
async function fixture(t, count = 12) {
  const root = await mkdtemp(path.join(tmpdir(), 'review-groups-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const documents = [];
  for (let index = 0; index < count; index++) {
    const contentMarkdown = '# 指南\n\n' + index, sourcePath = path.join(root, `doc-${index}.md`);
    await writeFile(sourcePath, contentMarkdown);
    documents.push({id: `D${index}`, title: '指南', contentMarkdown, sourcePath, sha256: hash(contentMarkdown)});
  }
  return {root, directory: path.join(root, 'groups'), preflight: {documents, preflightCandidates: []}, sdkIndex: unavailable, identity};
}
function worker(calls, options = {}) {
  return async ({job, contextPath, output}) => {
    calls.push(job.id);
    if (options.invoke) await options.invoke(job);
    const context = JSON.parse(await readFile(contextPath, 'utf8'));
    const records = [];
    if (job.role === 'plan') records.push({kind: 'metadata', value: {groupPlan: options.plan || modelPlan(job.documentIds)}});
    else for (const id of job.documentIds) records.push({kind: 'documentReviews', value: {id, status: 'reviewed', note: '已读完整原文'}});
    if (job.id === 'G01') records.push({kind: 'findings', value: {id: 'DOC-001', title: '口令策略规则冲突候选', severity: 'High'}});
    if (job.id === 'G01' && options.groupedChecks) records.push({kind: 'preflightChecks', value: {
      ids: ['PRE-001', 'PRE-002'], status: 'excluded', reason: '同一低风险格式规则，实际逐处复核依据保留给主审校验'}});
    if (job.role === 'cross') {
      assert.ok(context.groupPlan.groups.length, '跨组复核须获得规划中的主题关联与范围依据');
      if (!options.omitCross) for (const id of context.requiredCandidateRefs) records.push({kind: 'crossGroupChecks', value: {id, status: 'pending', reason: '已比对原文范围，生命周期限定仍待明确'}});
      records.push({kind: 'findings', value: {id: 'DOC-001', title: '跨组发现的新说明候选', severity: 'Low'}});
    }
    if (job.role === 'sdk' && !options.omitSDK) for (const file of context.sdkIndex.files) {
      const id = 'EVID-' + file.id;
      records.push({kind: 'evidence', value: {id, type: 'sdk', source: file.path, sha256: file.sha256, version: '26.0.0', locator: 'line 1'}});
      records.push({kind: 'sdkChecks', value: {id: file.id, status: 'verified', note: '核对声明与原文参数', evidenceRefs: [id]}});
    }
    await writeFile(output.recordsPath, records.map(record => JSON.stringify(record)).join('\n'));
    await writeFile(output.resultPath, JSON.stringify({status: 'completed', summary: job.id + ' 实际处理完成'}));
  };
}

test('组数采用模型方案，可少至一组或超过六组；不机械限定篇数', () => {
  const ids = Array.from({length: 31}, (_, index) => 'D' + index);
  assert.equal(validateReviewGroupPlan(modelPlan(ids, 1), ids).length, 1);
  const groups = validateReviewGroupPlan(modelPlan(ids, 9), ids);
  assert.equal(groups.length, 9);
  assert.equal(groups[8].id, 'G09');
  assert.deepEqual(groups.flatMap(group => group.documentIds).sort(), [...ids].sort());
  const bad = structuredClone(modelPlan(ids, 1));
  bad.groups[0].documentIds.pop();
  assert.throws(() => validateReviewGroupPlan(bad, ids), /遗漏/);
  bad.groups[0].documentIds.push('unknown');
  assert.throws(() => validateReviewGroupPlan(bad, ids), /未知/);
  bad.groups[0].documentIds = [...ids, ids[0]];
  assert.throws(() => validateReviewGroupPlan(bad, ids), /重复/);
});

test('并发有上限，失败只重跑失败组；完成结果和跨组新增候选都保留', async t => {
  const f = await fixture(t), calls = [];
  let running = 0, maximum = 0, fail = true;
  const invoke = worker(calls, {invoke: async job => {
    running++; maximum = Math.max(maximum, running);
    await new Promise(resolve => setTimeout(resolve, 15)); running--;
    if (fail && job.id === 'G02') throw new Error('本组中断');
  }});
  await assert.rejects(runReviewGroups({...f, concurrency: 2, invoke}), /本组中断/);
  const ledger = JSON.parse(await readFile(path.join(f.directory, 'ledger.json'), 'utf8'));
  assert.equal(ledger.jobs.G01.status, 'completed');
  const completed = Object.entries(ledger.jobs).filter(([, job]) => job.status === 'completed').map(([id]) => id);
  fail = false;
  const result = await runReviewGroups({...f, concurrency: 2, invoke});
  assert.ok(maximum <= 2);
  for (const id of completed) assert.equal(calls.filter(value => value === id).length, 1);
  assert.equal(calls.filter(value => value === 'G02').length, 2);
  assert.ok(result.aggregate.candidateRefs.includes('CROSS/DOC-001'));
  assert.ok(result.aggregate.requiredCandidateRefs.includes('G01/DOC-001'));
  const errors = checkGroupDispositions({findings: [], pendingVerifications: []}, result.aggregate);
  assert.ok(errors.some(error => error.includes('CROSS/DOC-001')));
  const final = {findings: [{id: 'DOC-009'}], pendingVerifications: [{id: 'PV-1'}], groupDispositions: [
    {id: 'G01/DOC-001', status: 'pending', reason: '具体证据待补', pendingRefs: ['PV-1']},
    {id: 'CROSS/DOC-001', status: 'retained', reason: '主审已对照原文', findingRefs: ['DOC-009']},
  ]};
  assert.deepEqual(checkGroupDispositions(final, result.aggregate), []);
  await writeFile(result.aggregate.groups[0].path, '{}');
  await assert.rejects(runReviewGroups({...f, invoke}), /被修改/);
});

test('无效规划不派发，修复后实际执行九组；恢复复用原规划且校验哈希', async t => {
  const f = await fixture(t, 31), calls = [], ids = f.preflight.documents.map(doc => doc.id);
  const bad = modelPlan(ids, 3);
  bad.groups[0].documentIds.pop();
  await assert.rejects(runReviewGroups({...f, invoke: worker(calls, {plan: bad})}), /遗漏/);
  assert.deepEqual(calls, ['PLAN']);
  const result = await runReviewGroups({...f, invoke: worker(calls, {plan: modelPlan(ids, 9)}), concurrency: 2});
  assert.equal(result.aggregate.groups.filter(group => group.role === 'group').length, 9);
  assert.equal(calls.filter(id => id === 'PLAN').length, 2);
  const before = [...calls];
  await runReviewGroups({...f, invoke: worker(calls, {plan: modelPlan(ids, 1)})});
  assert.deepEqual(calls, before, '完成规划和审查组均直接复用，不重新调用模型');
  await writeFile(result.aggregate.groupPlanPath, '{}');
  await assert.rejects(runReviewGroups({...f, invoke: worker(calls)}), /结果被修改：PLAN/);
});

test('权限拒绝后的产物缺失明确报告原因并保留失败单元，不伪装为完成', async t => {
  const f = await fixture(t, 2);
  await assert.rejects(runReviewGroups({...f, invoke: async () => ({permissionDenied: true})}), /PLAN 未提交 result.json.*工具权限拒绝/);
  const ledger = JSON.parse(await readFile(path.join(f.directory, 'ledger.json'), 'utf8'));
  assert.equal(ledger.jobs.PLAN.status, 'failed');
  assert.match(ledger.jobs.PLAN.error, /写入授权/);
  assert.deepEqual(Object.keys(ledger.jobs), ['PLAN']);
  await assert.rejects(runReviewGroups({...f, invoke: async ({output}) => {
    await writeFile(output.resultPath, JSON.stringify({status: 'completed', summary: '未写记录'}));
  }}), /未提交 records.jsonl/);
  const result = await runReviewGroups({...f, invoke: worker([])});
  assert.equal(result.aggregate.groups.filter(group => group.role === 'group').length, 1);
});

test('分组可保存并复用 ids 批量排除记录，交由最终语义校验；错误明确标记失败组', async t => {
  const f = await fixture(t, 2), calls = [];
  const result = await runReviewGroups({...f, invoke: worker(calls, {groupedChecks: true})});
  const value = JSON.parse(await readFile(result.aggregate.groups.find(group => group.id === 'G01').path, 'utf8'));
  assert.deepEqual(value.preflightChecks[0].ids, ['PRE-001', 'PRE-002']);
  await runReviewGroups({...f, invoke: worker(calls)});
  assert.equal(calls.filter(id => id === 'G01').length, 1);
  const other = await fixture(t, 2);
  await assert.rejects(runReviewGroups({...other, invoke: worker([], {invoke: async job => {
    if (job.id === 'G01') throw new Error('第 22 行格式错误');
  }})}), /审查单元 G01（group）失败：第 22 行/);
});

test('跨组遗漏高风险候选不能完成，恢复时只补 CROSS；输入变更拒绝混用', async t => {
  const f = await fixture(t, 2), calls = [];
  await assert.rejects(runReviewGroups({...f, invoke: worker(calls, {omitCross: true})}), /跨组复核缺少/);
  await runReviewGroups({...f, invoke: worker(calls)});
  assert.equal(calls.filter(id => id === 'G01').length, 1);
  assert.equal(calls.filter(id => id === 'CROSS').length, 2);
  await assert.rejects(runReviewGroups({...f, identity: {...identity, model: 'other/model'}, invoke: worker(calls)}), /拒绝混用/);
  await writeFile(f.preflight.documents[0].sourcePath, '# changed');
  await assert.rejects(runReviewGroups({...f, invoke: worker(calls)}), /输入快照已变化/);
});

test('暂停保留已完成组并停止派发，恢复复用，释放额外名额后再跨组', async t => {
  const f = await fixture(t), calls = [];
  let paused = false, released = false;
  await assert.rejects(runReviewGroups({...f, shouldStop: () => paused, invoke: worker(calls, {invoke: async job => {if (job.role === 'group') paused = true;}})}), error => error.code === 'review_paused');
  paused = false;
  await runReviewGroups({...f, shouldStop: () => paused, onGroupsComplete: () => {released = true;},
    invoke: worker(calls, {invoke: async job => {if (job.role === 'cross') assert.equal(released, true);}})});
  assert.equal(calls.filter(id => id === 'G01').length, 1);
});

test('SDK 独立核验不能只交索引，版本哈希定位核验后可恢复；修改 SDK 会被发现', async t => {
  const f = await fixture(t, 2), sdk = path.join(f.root, 'sdk');
  await mkdir(path.join(sdk, 'openharmony/ets/api'), {recursive: true});
  const file = path.join(sdk, 'openharmony/ets/api/@ohos.enterprise.adminManager.d.ts');
  await writeFile(file, '/** @since 26 */\nexport function startAdminProvision(): void;');
  const sdkIndex = await indexReviewSDK(sdk, ['openharmony/ets/api/@ohos.enterprise.*.d.ts']);
  assert.equal(sdkIndex.status, 'available');
  const calls = [];
  await assert.rejects(runReviewGroups({...f, sdkIndex, invoke: worker(calls, {omitSDK: true})}), /须覆盖全部索引文件/);
  const result = await runReviewGroups({...f, sdkIndex, invoke: worker(calls)});
  assert.equal(result.aggregate.sdkVerification.verified, 1);
  assert.equal(calls.filter(id => id === 'G01').length, 1);
  await writeFile(file, 'modified');
  await assert.rejects(verifyReviewSDK(sdkIndex), /SDK.*已变化/);
});

test('子代理工具保持禁用，审查进程仅能写自己的目录，SDK 和其他组只读', async t => {
  const f = await fixture(t, 1), workerDirectory = path.join(f.root, 'stages/quality/review-groups/G01/attempt-1');
  await mkdir(workerDirectory, {recursive: true});
  await writeFile(path.join(workerDirectory, 'context.json'), '{}');
  const engineRoot = path.resolve('engine');
  const command = buildOpenCodeCommand({executable: 'opencode', task: {mode: 'review', stageId: 'quality',
    reviewWorker: {role: 'group', directory: workerDirectory}, allowedScripts: [], reviewReadOnlyPaths: [path.join(workerDirectory, 'context.json')]},
    settings: {model: 'provider/model', sdk: f.root + '/sdk'}, workspace: f.root, engineRoot, delivery: f.root + '/delivery', prompt: 'fixture'});
  const permission = JSON.parse(command.env.OPENCODE_CONFIG_CONTENT).permission;
  assert.equal(permission.task, 'deny'); assert.equal(permission.webfetch, 'deny');
  assert.equal(permission.edit['*'], 'deny');
  assert.equal(permission.edit[await realpath(workerDirectory) + '/**'], 'allow');
  assert.equal(permission.edit[f.root + '/sdk/**'], 'deny');
  assert.equal(permission.edit[path.join(await realpath(workerDirectory), 'context.json')], 'deny');
  const database = path.join(await realpath(workerDirectory), 'opencode.db');
  assert.equal(command.env.OPENCODE_DB, database);
  for (const suffix of ['', '-wal', '-shm', '-journal']) assert.equal(permission.edit[database + suffix], 'deny');
});

test('部分完成组跨越失败尝试仍保留旧候选，增量恢复只补剩余文档', async t => {
  const f = await fixture(t, 2);
  let attempt = 0;
  const invoke = async ({job, output}) => {
    if (job.role === 'plan') {
      await writeFile(output.recordsPath, JSON.stringify({kind: 'metadata', value: {groupPlan: modelPlan(job.documentIds)}}));
      await writeFile(output.resultPath, JSON.stringify({status: 'completed', summary: '已规划'}));
      return;
    }
    if (job.role === 'cross') {
      await writeFile(output.recordsPath, '');
      await writeFile(output.resultPath, JSON.stringify({status: 'completed', summary: '完成跨组复核'}));
      return;
    }
    attempt++;
    if (attempt === 2) throw new Error('恢复时进程中断');
    const records = attempt === 1 ? [
      ...job.documentIds.map((id, index) => ({kind: 'documentReviews', value: {id, status: index ? 'partial' : 'reviewed', note: '实际范围', ...(index ? {nextAction: '续读后半部分'} : {})}})),
      {kind: 'findings', value: {id: 'DOC-001', title: '已发现候选', severity: 'Low'}},
    ] : [{kind: 'documentReviews', value: {id: job.documentIds[1], status: 'reviewed', note: '已续读余下全文'}}];
    await writeFile(output.recordsPath, records.map(item => JSON.stringify(item)).join('\n'));
    await writeFile(output.resultPath, JSON.stringify({status: attempt === 1 ? 'partial' : 'completed', summary: '保留实际阅读状态'}));
  };
  await assert.rejects(runReviewGroups({...f, invoke}), /尚未完成/);
  await assert.rejects(runReviewGroups({...f, invoke}), /进程中断/);
  const result = await runReviewGroups({...f, invoke});
  assert.deepEqual(result.aggregate.candidateRefs, ['G01/DOC-001']);
  const group = JSON.parse(await readFile(result.aggregate.groups[0].path, 'utf8'));
  assert.ok(group.documentReviews.every(item => item.status === 'reviewed'));
});

test('SDK 待核可由主审补证完成，错误哈希与无证据不能清除待核', () => {
  const file = {id: 'SDK-0001', path: '/sdk/file.d.ts', sha256: hash('sdk')};
  const aggregate = {sdkIndex: {files: [file]}, sdkVerification: {total: 1, verified: 0, pending: 1, notApplicable: 0, pendingIds: [file.id]}};
  const report = {sdkResolutions: [{id: file.id, status: 'verified', note: '已对照参数与约束', evidenceRefs: ['EVID-001']}],
    evidence: [{id: 'EVID-001', type: 'sdk', source: file.path, sha256: 'wrong', version: '26.0.0', locator: 'line 10'}]};
  assert.equal(resolveSDKReview(report, aggregate).errors.length, 1);
  assert.equal(resolveSDKReview(report, aggregate).summary.pending, 1);
  report.evidence[0].sha256 = file.sha256;
  const resolved = resolveSDKReview(report, aggregate);
  assert.deepEqual(resolved.errors, []);
  assert.equal(resolved.summary.pending, 0);
  assert.equal(resolved.summary.verified, 1);
  assert.equal(aggregate.sdkVerification.pending, 1, '原始组内核验台账不被覆盖');
  report.evidence = [];
  assert.equal(resolveSDKReview(report, aggregate).summary.pending, 1);
});

test('语法失败无继承基线，恢复须完整重交；缺失阅读台账给出具体文档ID',async t=>{
  const f=await fixture(t,1),baseWorker=worker([]);
  let attempt=0;
  const invoke=async args=>{
    if(args.job.role!=='group') return baseWorker(args);
    attempt++;
    const context=JSON.parse(await readFile(args.contextPath,'utf8'));
    assert.equal(context.recovery.recordsInherited,false);
    assert.equal(context.recovery.validatedBasePath,null);
    if(attempt===1){
      await writeFile(args.output.recordsPath,JSON.stringify({kind:'documentReviews',value:{id:'D0',status:'reviewed',note:'完整阅读'}})+'\n{"kind":"findings","value":');
    } else if(attempt===2){
      assert.equal(context.previousAttempt.path,undefined);
      assert.equal(context.recovery.rawAttemptPaths.length,1);
      await writeFile(args.output.recordsPath,JSON.stringify({kind:'findings',value:{id:'DOC-001',title:'原有发现',severity:'Low'}}));
    } else {
      assert.equal(context.recovery.rawAttemptPaths.length,2);
      await baseWorker(args);return;
    }
    await writeFile(args.output.resultPath,JSON.stringify({status:'completed',summary:'保留原有结论'}));
  };
  await assert.rejects(runReviewGroups({...f,invoke}),/第 2 行.*完整重交/);
  await assert.rejects(runReviewGroups({...f,invoke}),/D0 缺少 documentReviews/);
  const result=await runReviewGroups({...f,invoke});
  const group=JSON.parse(await readFile(result.aggregate.groups[0].path,'utf8'));
  assert.equal(group.documentReviews[0].id,'D0');assert.equal(group.findings.length,1);
});

test('组内格式恢复保留原始文件与修复副本，完成前仍执行阅读覆盖校验',async t=>{
 const f=await fixture(t,1),base=worker([]);let sourcePath,original;
 const invoke=async args=>{
  await base(args);if(args.job.role!=='group')return;
  sourcePath=args.output.recordsPath;
  original=(await readFile(sourcePath,'utf8')).split('\n').map(row=>row.slice(0,-1)).join('\n');
  await writeFile(sourcePath,original);
 };
 const result=await runReviewGroups({...f,invoke});
 assert.equal(await readFile(sourcePath,'utf8'),original);
 const directory=path.dirname(sourcePath);
 const report=JSON.parse(await readFile(path.join(directory,'records-format.json'),'utf8'));
 assert.equal(report.repairs.length,2);assert.equal(report.errors.length,0);
 assert.notEqual(report.originalSha256,report.repairedSha256);
 const repaired=await readFile(path.join(directory,'records.repaired.jsonl'),'utf8');
 assert.equal(hash(repaired),report.repairedSha256);
 assert.ok(result.aggregate.candidateRefs.includes('G01/DOC-001'));
 const bad=await fixture(t,1);
 await assert.rejects(runReviewGroups({...bad,invoke:async args=>{
  await base(args);if(args.job.role==='group')await writeFile(args.output.recordsPath,
   JSON.stringify({kind:'findings',value:{id:'DOC-001',title:'候选',severity:'Low'}}).slice(0,-1));
 }}),/D0 缺少 documentReviews/);
});
