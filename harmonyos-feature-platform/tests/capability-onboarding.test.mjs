import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createCapabilityOnboarding } from '../lib/capability-onboarding.mjs';
import { engineFiles, filesHash } from '../lib/capability-versions.mjs';
import { loadCapabilities } from '../lib/capabilities.mjs';
import { createSkillEditor } from '../lib/skill-editor.mjs';
import { onboardingUrl, documentLinks } from '../lib/capability-onboarding-docs.mjs';
import { documentBatches, mergeCapability } from '../lib/capability-onboarding-plan.mjs';

const rootUrl = 'https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/new-feature';
const apiUrl = 'https://developer.huawei.com/consumer/cn/doc/harmonyos-references/new-api';
const content = '这是新特性官网提供的完整原文依据，用于验证来源和能力包接入。';
async function output(url = rootUrl) {
  const scenarios = JSON.parse(await readFile(new URL('../engine/capabilities/float-view/scenarios.json', import.meta.url), 'utf8'));
  scenarios.featureId = 'new-feature'; scenarios.displayName = '新特性';
  scenarios.reviewDocuments = [{ snapshotId: 'new-guide', role: 'guide' }];
  scenarios.entryPoints = [{ snapshotId: 'new-guide', title: '新特性官网', officialUrl: url }];
  scenarios.scenarios = scenarios.scenarios.slice(0, 1); scenarios.scenarios[0].sources = ['new-guide'];
  return { feature: { id: 'new-feature', displayName: '新特性', aliases: ['New Feature'] }, scenarios, routing: '# 新特性\n', summary: '场景已登记，实际运行待验证。' };
}
const analysis = context => ({ globalConstraints: [], coveredParts: context.documents ? context.documents.map(d => d.id) : context.analyses.flatMap(x => x.coveredParts), notes: '已分析每个分片，功能及约束依据以对应官网资料为准。' });
const modelReady = context => ({ready:true,documentIds:context.documents.map(d=>d.id),notes:'结构已就绪',gaps:[]});
const requestParts = ({context}) => {
  const gaps=context.documents.flatMap(d=>d.parts.filter(p=>!context.completedPartIds.includes(p.id)).map(p=>({id:p.id,field:'场景约束主题',missing:'确认该章节的结构主题',documentId:d.id,partId:p.id}))).slice(0,4);
  return gaps.length ? {...modelReady(context),ready:false,gaps} : modelReady(context);
};
async function generationFixture(context) {
  const result=await output(context.documents[0].url),unit=context.generationUnit;
  if(unit.kind==='plan')return {feature:result.feature,routePlans:result.scenarios.routes.map(r=>({id:r.id,title:r.displayName})),scenarioPlans:result.scenarios.scenarios.map(s=>({id:s.id,title:s.displayName,route:s.route}))};
  if(unit.kind==='common')return {common:Object.fromEntries(unit.fields.map(k=>[k,result.scenarios[k]]))};
  if(unit.kind==='scenarios')return {scenarios:result.scenarios.scenarios.filter(s=>unit.scenarioIds.includes(s.id)).map(s=>({...s,sources:[context.sourceMap.entryPoints[0].snapshotId]}))};
  if(unit.kind==='routing')return {routing:result.routing,summary:result.summary};
  throw new Error('unexpected generation unit');
}
async function fixture(t, options = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cap-onboarding-'));
  const engineRoot = path.join(root, 'engine'), dataRoot = path.join(root, 'data'), services = [];
  for (const f of await engineFiles(new URL('../engine', import.meta.url).pathname)) {
    const target = path.join(engineRoot, f.name); await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, f.data);
  }
  const create = async () => {
    const service = await createCapabilityOnboarding({ engineRoot, dataRoot,
      generate: async ({ context }) => context.phase === 'analyze' || !context.contract ? analysis(context) : output(),
      fetchDocument: async () => ({ title: '新特性', content }), ...options,
      generate: async args => args.context.phase === 'generate' ? (options.generationGenerate ? options.generationGenerate(args) : generationFixture(args.context)) : args.context.phase === 'model' ? (options.modelGenerate ? options.modelGenerate(args) : { ready: true, documentIds: args.context.documents.map(d => d.id), notes: '已有摘要足够构造能力结构，规范事实待执行核验', gaps: [] }) : args.context.phase === 'explore' ? (options.exploreGenerate ? options.exploreGenerate(args) : { stop: false, reason: '补齐相关API', gaps: [], selected: args.context.candidates.slice(0, args.context.maxSelected).map(d => ({ id: d.id, reason: '相关文档' })), excluded: [] }) : args.context.phase === 'filter' ? (options.filterGenerate ? options.filterGenerate(args) : { decisions: args.context.documents.map(d => ({ id: d.id, category: 'core', reason: '正文直接描述本特性', summary: '本特性的接口、约束及场景主题，具体规范执行时核验' })) }) : options.generate ? options.generate(args) : args.context.phase === 'analyze' || !args.context.contract ? analysis(args.context) : output() });
    services.push(service); return service;
  };
  const service = await create();
  t.after(async () => { for (const s of services) await s.shutdown(); await rm(root, { recursive: true, force: true }); });
  return { root, engineRoot, dataRoot, service, create };
}
async function terminal(service, id) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const job = service.get(id);
    if (!['pending', 'running', 'queued', 'cancelling', 'abandoning'].includes(job.status)) return job;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail('任务未按时结束');
}
async function confirm(service, id, modify = docs => docs) {
  const job = await terminal(service, id); assert.equal(job.status, 'scope_review', job.error);
  await service.confirm(id, { revision: job.scopeRevision, documents: modify(job.documents.map(d => ({ url: d.url, included: d.included, role: d.role, reason: d.reason }))) });
  return terminal(service, id);
}
async function apply(service, id) {
  const job = await terminal(service, id); assert.equal(job.status, 'awaiting_apply', job.error);
  await service.apply(id, { revision: job.draftRevision }); return terminal(service, id);
}

test('官网链接规范化，跳链去重并拒绝非官方、凭据、资产与站点导航', () => {
  assert.equal(onboardingUrl(rootUrl + '#section'), rootUrl);
  for (const url of ['http://developer.huawei.com/consumer/cn/doc/a/b', 'https://example.com/a', 'https://user:pass@developer.huawei.com/consumer/cn/doc/a/b', 'https://developer.huawei.com/consumer/cn/']) assert.throws(() => onboardingUrl(url));
  assert.deepEqual(documentLinks(`[API](${apiUrl}#a) [重复](${apiUrl}) [外部](https://example.com) [图片](a.png)`, rootUrl), [apiUrl]);
  assert.deepEqual(documentLinks(`[参考][api]\n\n[api]: ${apiUrl}\n\n<a href="${rootUrl}-html">更多</a>\n\n\`\`\`md\n[代码示例](${rootUrl}-code)\n\`\`\``, rootUrl), [apiUrl, rootUrl+'-html']);
});

test('48篇同一特性输入及正文跳链全部登记，确认前仅调用筛选AI，查看差异后才应用一个包', async t => {
  let aiCalls = 0;
  const urls = Array.from({ length: 48 }, (_, i) => rootUrl + '-' + i), fetched = [];
  const f = await fixture(t, {
    fetchDocument: async url => { fetched.push(url); return { title: url, content: content + `\n[API](${apiUrl})` }; },
    generate: async ({ context }) => { aiCalls++; return context.contract ? output(urls[0]) : analysis(context); },
  });
  const shared = createSkillEditor(f); const sharedState = await shared.create();
  await shared.write({ revision: sharedState.revision, path: 'references/local.md', content: '保留我的草稿' });
  const before = filesHash(await engineFiles(f.engineRoot));
  const created = await f.service.create({ featureName: '新特性', urls, scope: '新特性的点击效果', model: 'test/model' });
  const scope = await terminal(f.service, created.id);
  assert.equal(scope.status, 'scope_review'); assert.equal(scope.documents.length, 49); assert.equal(aiCalls, 0);
  assert.equal(new Set(fetched).size, 49); assert.equal(scope.documents.find(d => d.url === apiUrl).parents.length, 48);
  assert.equal(scope.coverage.pending, 0);
  const review = await confirm(f.service, created.id);
  assert.equal(review.status, 'awaiting_apply', review.error); assert.equal(filesHash(await engineFiles(f.engineRoot)), before);
  assert.ok(review.changes.some(c => c.before !== c.after));
  const job = await apply(f.service, created.id); assert.equal(job.status, 'done', job.error);
  const added = (await loadCapabilities(f.engineRoot)).features.find(item => item.id === 'new-feature');
  assert.equal(added.packageVersion, '1.0.0'); assert.equal(added.reviewDocuments.length, 49);
  assert.equal((await shared.read('references/local.md')).content, '保留我的草稿');
  assert.equal((await f.create()).get(job.id).status, 'done');
});

test('预算和深度只暂停发现，不丢失候选；失败可单独重试，排除自动记录原因，清单防过期提交', async t => {
  let fail = true; const fetched = [];
  const f = await fixture(t, { fetchDocument: async url => {
    fetched.push(url);
    if (url === apiUrl && fail) throw new Error('网络错误');
    return { title: url, content: url === rootUrl ? `${content}\n[API](${apiUrl})` : content + `\n[更多](${rootUrl}-child)` };
  } });
  const id = (await f.service.create({ featureName: '新特性', urls: [rootUrl], limits: { pageBudget: 1, maxDepth: 1 } })).id;
  let job = await terminal(f.service, id);
  assert.equal(job.documents.length, 2); assert.equal(job.coverage.pending, 1); assert.ok(job.boundary);
  await assert.rejects(f.service.confirm(id, { revision: job.scopeRevision - 1, documents: job.documents }), /已变化/);
  await assert.rejects(confirm(f.service, id), /尚未成功读取/);
  await f.service.discover(id); job = await terminal(f.service, id); assert.equal(job.coverage.failed, 1);
  fail = false; await f.service.discover(id, { retryFailed: true }); job = await terminal(f.service, id);
  assert.equal(fetched.filter(x => x === rootUrl).length, 1); assert.equal(job.coverage.pending, 1);
  await f.service.discover(id, { documents: job.documents.map(d => ({ url:d.url, role:d.role, included:d.url!==rootUrl+'-child', reason:'' })) });
  job=await terminal(f.service,id);
  assert.equal(job.documents.find(d=>d.url===rootUrl+'-child').reason,'用户选择本次不纳入此文档');
  job = await confirm(f.service, id, docs => docs.map(d => d.url === rootUrl + '-child' ? { ...d, included: false, reason: '本次只覆盖主能力，不含关联扩展' } : d));
  assert.equal(job.status, 'awaiting_apply', job.error); assert.equal(job.coverage.excluded, 1);
});

test('完整长正文分片而非截断；中断后复用已完成批次和抓取快照', async t => {
  const long = '这是完整正文及API约束。'.repeat(6000); const seen = [];
  const batches = documentBatches([{ url: rootUrl, content: long }]);
  assert.equal(batches.flat().map(d => d.content).join(''), long);
  let fail = true, fetches = 0, completedCalls = 0;
  const f = await fixture(t, { modelGenerate:requestParts, fetchDocument: async () => { fetches++; return { title: '长文档', content: long }; }, generate: async ({ context }) => {
    if (context.contract) return output();
    if (!context.documents) return analysis(context);
    if (context.documents[0].offset > 0 && fail) throw new Error('模拟中断');
    seen.push(...context.documents); completedCalls++; return analysis(context);
  } });
  const id = (await f.service.create({ featureName: '新特性', url: rootUrl })).id;
  let job = await confirm(f.service, id); assert.equal(job.status, 'failed'); assert.equal(job.batches[0].status, 'done');
  await f.service.shutdown(); fail = false;
  const reopened = await f.create(); await reopened.retry(id); job = await terminal(reopened, id);
  assert.equal(job.status, 'awaiting_apply', job.error); assert.equal(fetches, 1);
  assert.equal(completedCalls, batches.flat().length); assert.equal(seen.map(d => d.content).join(''), long);
});

test('扩充保留已有ID、人工场景、策略及其他文件，追加文档并升级版本；同ID冲突不能覆盖', async t => {
  const f = await fixture(t);
  const id = (await f.service.create({ featureName: '新特性', url: rootUrl })).id;
  await confirm(f.service, id); await apply(f.service, id);
  const file = path.join(f.engineRoot, 'capabilities/new-feature/scenarios.json');
  const before = JSON.parse(await readFile(file, 'utf8'));
  before.customPolicy = { manual: true }; await writeFile(file, JSON.stringify(before));
  // Extension generator only proposes additions; no new scenarios are required for extra reference docs.
  const extender = await createCapabilityOnboarding({ engineRoot: f.engineRoot, dataRoot: path.join(f.root, 'extension'),
    fetchDocument: async () => ({ title: '追加API', content }), generate: async ({ context }) => context.phase === 'model' ? modelReady(context) : context.phase === 'filter' ? {decisions:context.documents.map(d=>({id:d.id,category:'core',reason:'直接相关'}))} : context.contract ? {
      feature: { id: 'new-feature', displayName: '不能改名', aliases: [] },
      scenarios: { featureId: 'new-feature', scenarios: [], entryPoints: [] }, routing: '',
    } : analysis(context) });
  t.after(() => extender.shutdown());
  const next = (await extender.create({ featureName: '不允许的重命名', url: apiUrl, targetFeatureId: 'new-feature' })).id;
  await confirm(extender, next); const done = await apply(extender, next); assert.equal(done.packageVersion, '1.0.1'); assert.equal(done.featureName, '新特性');
  const after = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual(after.scenarios, before.scenarios); assert.deepEqual(after.customPolicy, before.customPolicy);
  assert.equal(after.reviewDocuments.length, 2); assert.equal(after.entryPoints.length, 2);
  assert.throws(() => mergeCapability(before, { featureId: 'new-feature', scenarios: [{ ...before.scenarios[0], description: '覆盖人工内容' }] }), /冲突/);
});

test('契约修复、未确认入口和已有特性冒名均不能绕过，engine变化阻止应用', async t => {
  let repairs = 0;
  const f = await fixture(t, { generate: async ({ context }) => {
    if (!context.contract) return analysis(context);
    const result = await output(); if (!repairs++) result.scenarios.scenarios[0].requiredChecks = ['static'];
    else assert.match(context.errors.join(''), /build/); return result;
  } });
  const id = (await f.service.create({ featureName: '新特性', url: rootUrl })).id;
  assert.equal((await confirm(f.service, id)).status, 'awaiting_apply'); assert.equal(repairs, 2);
  await writeFile(path.join(f.engineRoot, 'references/external.md'), '外部修改');
  await f.service.apply(id, { revision: f.service.get(id).draftRevision });
  assert.match((await terminal(f.service, id)).error, /其他位置修改/);
  const g = await fixture(t, { generate: async ({ context }) => context.contract ? output(apiUrl) : analysis(context) });
  const failed = await confirm(g.service, (await g.service.create({ featureName: '新特性', url: rootUrl })).id);
  assert.equal(failed.status, 'failed'); assert.match(failed.error, /确认的正文来源/);
  const h = await fixture(t, { generate: async ({ context }) => {
    if (!context.contract) return analysis(context);
    const result = await output(); result.feature.id = 'float-view'; result.scenarios.featureId = 'float-view'; return result;
  } });
  assert.match((await confirm(h.service, (await h.service.create({ featureName: '新特性', url: rootUrl })).id)).error, /已存在/);
});

test('AI完整覆盖校验失败不缓存，重试可修复；有歧义等待回答，不占执行名额', async t => {
  let broken = true, slots = 0;
  const f = await fixture(t, { modelGenerate:requestParts, withExecutionSlot: async (run, { signal }) => { slots++; try { return await run(signal); } finally { slots--; } }, generate: async ({ context }) => {
    if (context.contract) return output();
    if (broken) return { coveredParts: [], notes: '漏项' };
    if (!context.replies.length) return { question: '需要覆盖哪种效果？' };
    return analysis(context);
  } });
  const id = (await f.service.create({ featureName: '新特性', url: rootUrl })).id;
  assert.equal((await confirm(f.service, id)).status, 'failed'); assert.equal(slots, 0);
  broken = false; await f.service.retry(id); assert.equal((await terminal(f.service, id)).status, 'waiting');
  await assert.rejects(f.service.retry(id), /补充问题/);
  await f.service.retry(id, { reply: '按钮效果' }); assert.equal((await terminal(f.service, id)).status, 'awaiting_apply');
  assert.equal(slots, 0);
});

test('取消排队及重启恢复不应用部分草稿，损坏记录隔离且保留原文件', async t => {
  let started;
  const ready = new Promise(resolve => started = resolve);
  const f = await fixture(t, { generate: async ({ signal }) => { started(); return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
    if (signal.aborted) reject(new Error('cancelled'));
  }); } });
  const id = (await f.service.create({ featureName: '新特性', url: rootUrl })).id; await terminal(f.service, id);
  const job = f.service.get(id);
  await f.service.confirm(id, { revision: job.scopeRevision, documents: job.documents }); await ready;
  await assert.rejects(f.service.create({ featureName: '新特性', url: rootUrl }), /已有/);
  await f.service.cancel(id); assert.equal((await terminal(f.service, id)).status, 'cancelled');
  await f.service.shutdown();
  const file = path.join(f.dataRoot, 'capability-onboarding', id, 'job.json');
  const saved = JSON.parse(await readFile(file, 'utf8')); saved.status = 'running'; await writeFile(file, JSON.stringify(saved));
  const damagedId = 'ON-00000000-0000-0000-0000-000000000000';
  const damaged = path.join(f.dataRoot, 'capability-onboarding', damagedId); await mkdir(damaged); await writeFile(path.join(damaged, 'job.json'), 'broken-original');
  const reopened = await f.create(); assert.equal(reopened.get(id).status, 'interrupted');
  assert.equal(reopened.get(damagedId).status, 'unreadable'); await assert.rejects(reopened.retry(damagedId), /修复原文件/);
  assert.equal(await readFile(path.join(damaged, 'job.json'), 'utf8'), 'broken-original');
});

test('复用多篇分片摘要，保留全部来源且不强制正文重分析', async t => {
  const urls = [rootUrl, ...Array.from({ length: 19 }, (_, i) => rootUrl + '-' + i)];
  let generated=false;
  const f=await fixture(t,{generationGenerate:async({context})=>{if(context.generationUnit.kind==='plan'){const ids=new Set(context.analyses.flatMap(a=>a.coveredParts));assert.equal(ids.size,40);assert.ok([...ids].every(id=>id.startsWith('summary:')));generated=true;}return generationFixture(context);},fetchDocument:async()=>({title:'长文档',content:'文'.repeat(24001)}),generate:async({context})=>{
    assert.equal(context.phase,'merge'); assert.ok(context.contract);
    const ids=new Set(context.analyses.flatMap(a=>a.coveredParts));assert.equal(ids.size,40);
    assert.ok([...ids].every(id=>id.startsWith('summary:')));generated=true;return output();
  }});
  const id=(await f.service.create({featureName:'新特性',urls})).id;
  const job=await confirm(f.service,id);assert.equal(job.status,'awaiting_apply',job.error);
  assert.ok(generated);assert.equal(job.modeling.reusedDocuments,20);assert.equal(job.modeling.readParts,0);
  await apply(f.service,id);assert.equal((await loadCapabilities(f.engineRoot)).features.find(x=>x.id==='new-feature').reviewDocuments.length,20);
});

test('可仅重试指定文档，非法选择不污染清单；显式补充的跳链升级为用户来源', async t => {
  const calls = [];
  const f = await fixture(t, {fetchDocument:async url=>{calls.push(url); if(url!==rootUrl) throw new Error('暂时失败');return {title:'入口',content:content+`\n[API](${apiUrl})`};}});
  const id=(await f.service.create({ featureName: '新特性',url:rootUrl})).id;let job=await terminal(f.service,id);
  assert.equal(job.coverage.failed,1);
  await assert.rejects(f.service.discover(id,{documents:[{url:rootUrl,included:false,reason:'',role:'invalid'}]}),/文档类别无效/);
  assert.equal(f.service.get(id).documents[0].included,true);
  const before=calls.length;
  await f.service.discover(id,{retryUrls:[apiUrl]});job=await terminal(f.service,id);
  assert.deepEqual(calls.slice(before),[apiUrl]);
  await f.service.discover(id,{urls:[apiUrl],documents:job.documents});job=await terminal(f.service,id);
  assert.equal(job.documents.find(d=>d.url===apiUrl).origin,'input');
});

test('新包名称必填且检查名称、ID、别名；生成和修复沿用用户名称，重启保留', async t => {
  const f=await fixture(t,{generate:async({context})=>{
    assert.equal(context.expectedFeatureName,'用户指定名称');
    if(!context.contract)return analysis(context);
    const generated=await output();generated.feature.displayName='AI擅自改名';generated.scenarios.displayName='另一个名字';return generated;
  }});
  await assert.rejects(f.service.create({url:rootUrl}),/能力包名称必填/);
  await assert.rejects(f.service.create({url:rootUrl,featureName:'   '}),/能力包名称必填/);
  await assert.rejects(f.service.create({url:rootUrl,featureName:'名'.repeat(101)}),/最多 100/);
  const registry=JSON.parse(await readFile(path.join(f.engineRoot,'capabilities/registry.json'),'utf8'));
  const existing=registry.features.find(f=>f.aliases?.length);
  for(const featureName of [existing.displayName,existing.id.toUpperCase(),existing.aliases[0]])
    await assert.rejects(f.service.create({url:rootUrl,featureName}),/重复/);
  const id=(await f.service.create({url:rootUrl,featureName:' 用户指定名称 '})).id;
  assert.equal((await terminal(f.service,id)).featureName,'用户指定名称');
  await f.service.shutdown();const reopened=await f.create();
  assert.equal(reopened.get(id).requestedFeatureName,'用户指定名称');
  assert.equal((await confirm(reopened,id)).featureName,'用户指定名称');
  await apply(reopened,id);
  assert.equal((await loadCapabilities(f.engineRoot)).features.find(x=>x.id==='new-feature').name,'用户指定名称');
  assert.equal(JSON.parse(await readFile(path.join(f.engineRoot,'capabilities/new-feature/scenarios.json'),'utf8')).displayName,'用户指定名称');
});


test('自动筛选入口和跳链导航及无关内容，专属依赖与不确定项保留；人工恢复不被覆盖', async t => {
  const urls = ['navigation', 'unrelated', 'dependency', 'uncertain'].map(x => rootUrl + '-' + x);
  let failFilter = false;
  const f = await fixture(t, {
    fetchDocument: async url => ({ title: url, content: url === rootUrl ? content + urls.map(u => `\n[链接](${u})`).join('') : content }),
    filterGenerate: async ({ context }) => {
      if (failFilter) throw new Error('模型暂时不可用');
      return { decisions: context.documents.map(d => ({ id: d.id, category: urls.includes(d.url) ? d.url.split('-').at(-1) : 'unrelated', reason: '正文判断依据：' + d.url })) };
    },
  });
  const id = (await f.service.create({ featureName: '新特性', url: rootUrl })).id;
  let job = await terminal(f.service, id);
  assert.equal(job.filterWarning, '');
  assert.equal(job.documents.find(d => d.url === rootUrl).included, false);
  assert.equal(job.documents.find(d => d.url === urls[0]).included, false);
  assert.equal(job.documents.find(d => d.url === urls[1]).included, false);
  assert.equal(job.documents.find(d => d.url === urls[2]).included, true);
  assert.equal(job.documents.find(d => d.url === urls[3]).included, true);
  const documents = job.documents.map(d => ({ url: d.url, included: d.url === urls[0] ? true : d.included, role: d.role, reason: d.url === urls[0] ? '' : d.reason }));
  await f.service.discover(id, { documents, retryUrls: [urls[0]], revision: job.scopeRevision });
  job = await terminal(f.service, id);
  assert.equal(job.documents.find(d => d.url === urls[0]).manualSelection, true);
  assert.equal(job.documents.find(d => d.url === urls[0]).included, true);
  failFilter = true;
  await f.service.discover(id, { urls: [rootUrl + '-new'] });
  job = await terminal(f.service, id);
  assert.equal(job.status, 'scope_review'); assert.match(job.filterWarning, /模型暂时不可用/);
  assert.equal(job.documents.find(d => d.url === rootUrl + '-new').included, true);
});

test('长文档任一分片相关时整篇保留，筛选不截断正文', async t => {
  const long = '文'.repeat(50000); const seen = [];
  const f = await fixture(t, {
    fetchDocument: async url => ({ title: url, content: url === rootUrl ? `[API](${apiUrl})` : long }),
    filterGenerate: async ({ context }) => ({ decisions: context.documents.map(d => {
      if (d.url === apiUrl) seen.push(d);
      return { id: d.id, category: d.offset === 48000 ? 'dependency' : 'unrelated', reason: '分片依据' };
    }) }),
  });
  const id = (await f.service.create({ featureName: '新特性', url: rootUrl })).id;
  const job = await terminal(f.service, id);
  assert.equal(seen.map(d => d.content).join(''), long);
  assert.equal(job.documents.find(d => d.url === apiUrl).included, true);
});


test('筛选漏项不缓存，保留选择并允许后续重试修复', async t => {
  let broken = true, calls = 0;
  const f = await fixture(t, { filterGenerate: async ({ context }) => {
    calls++;
    return { decisions: broken ? [] : context.documents.map(d => ({ id: d.id, category: 'core', reason: '正文相关' })) };
  } });
  const id = (await f.service.create({ featureName: '新特性', url: rootUrl })).id;
  let job = await terminal(f.service, id);
  assert.match(job.filterWarning, /完整有效/); assert.equal(job.documents[0].included, true);
  broken = false; await f.service.discover(id); job = await terminal(f.service, id);
  assert.equal(calls, 2); assert.equal(job.filterWarning, ''); assert.equal(job.documents[0].filter.category, 'core');
});

test('逐轮探索只读取模型选中的相关链接，保留来源上下文并排除明确导航', async t => {
  const navigation = rootUrl + '-nav', child = rootUrl + '-child', fetched = [], plans = [];
  const f = await fixture(t, {
    fetchDocument: async url => {
      fetched.push(url);
      return { title: url, content: url === rootUrl ? `卡片交互参考：[相关API](${apiUrl})；[文档总览](${navigation})` : `[无关扩展](${child})` };
    },
    filterGenerate: async ({ context }) => ({ decisions: context.documents.map(d => ({ id: d.id, category: 'core', reason: '正文涉及卡片交互', summary: '提供卡片事件回调及通信API，相关实现依赖事件通信。' })) }),
    exploreGenerate: async ({ context }) => {
      plans.push(context);
      assert.ok(context.documents.every(d => d.filter.summary.includes('卡片事件')));
      assert.ok(context.candidates.every(d => d.sources.length && d.sources[0].linkContext));
      return { stop: !context.candidates.some(d => d.url === apiUrl), reason: '补齐事件API后其余均为无关入口', gaps: [],
        selected: context.candidates.filter(d => d.url === apiUrl).map(d => ({ id: d.id, reason: '补齐事件接口' })),
        excluded: context.candidates.filter(d => d.url !== apiUrl).map(d => ({ id: d.id, category: d.url === navigation ? 'navigation' : 'unrelated', reason: '来源明确为总览或无关扩展' })) };
    },
  });
  const id = (await f.service.create({ featureName: '卡片交互', url: rootUrl })).id;
  const job = await terminal(f.service, id);
  assert.deepEqual(fetched, [rootUrl, apiUrl]); assert.equal(plans.length, 2);
  assert.equal(plans[0].candidates.find(d => d.url === apiUrl).title, '相关API');
  assert.equal(job.exploration.stop, 'converged'); assert.equal(job.exploration.rounds, 2);
  assert.equal(job.documents.find(d => d.url === navigation).status, 'pending');
  assert.equal(job.documents.find(d => d.url === navigation).included, false);
  assert.match(job.boundary, /不代表资料完整覆盖/);
});

test('读取预算限制累计探索量，继续探索复用快照；深度边界明确保留候选', async t => {
  const child = rootUrl + '-child', fetched = [];
  const f = await fixture(t, { fetchDocument: async url => {
    fetched.push(url);
    return { title: url, content: url === rootUrl ? `[API](${apiUrl})` : url === apiUrl ? `[子页](${child})` : content };
  } });
  const id = (await f.service.create({ featureName: '新特性', url: rootUrl, limits: { pageBudget: 2, maxDepth: 3 } })).id;
  let job = await terminal(f.service, id);
  assert.equal(job.exploration.stop, 'budget'); assert.equal(job.exploration.fetched, 2);
  assert.equal(job.documents.find(d => d.url === child).status, 'pending');
  await f.service.discover(id); job = await terminal(f.service, id);
  assert.deepEqual(fetched, [rootUrl, apiUrl, child]); assert.equal(job.explorationHistory.length, 2);
  assert.equal(job.exploration.fetched, 1); assert.equal(job.exploration.stop, 'converged');
  const second = (await f.service.create({ featureName: '另一个特性', url: rootUrl, limits: { maxDepth: 1 } })).id;
  job = await terminal(f.service, second);
  assert.equal(job.exploration.stop, 'depth'); assert.equal(job.coverage.pending, 1);
  await f.service.discover(second, { limits: { maxDepth: 2 } }); job = await terminal(f.service, second);
  assert.equal(job.coverage.pending, 0);
});

test('模型少选或提前停止时待判断链接不自动排除；越权选择失败可重试', async t => {
  let broken = true;
  const fetched = [];
  const f = await fixture(t, {
    fetchDocument: async url => { fetched.push(url); return { title: url, content: url === rootUrl ? `[API](${apiUrl})` : content }; },
    exploreGenerate: async ({ context }) => ({ stop: false, reason: '读取依赖', gaps: [], selected: [{ id: broken ? 'invented-id' : context.candidates[0].id, reason: '必要接口' }], excluded: [] }),
  });
  const id = (await f.service.create({ featureName: '新特性', url: rootUrl })).id;
  let job = await terminal(f.service, id);
  assert.equal(job.exploration.stop, 'model_error'); assert.deepEqual(fetched, [rootUrl]);
  assert.equal(job.documents.find(d => d.url === apiUrl).included, true);
  broken = false; await f.service.discover(id); job = await terminal(f.service, id);
  assert.equal(job.exploration.stop, 'converged'); assert.deepEqual(fetched, [rootUrl, apiUrl]);
  const g = await fixture(t, {
    fetchDocument: async () => ({ title: '指南', content: `[API](${apiUrl})` }),
    exploreGenerate: async () => ({ stop: true, reason: '现有上下文不足，保留待判断', gaps: ['依赖接口范围不确定'], selected: [], excluded: [] }),
  });
  const other = (await g.service.create({ featureName: '新特性', url: rootUrl })).id;
  job = await terminal(g.service, other);
  assert.equal(job.exploration.stop, 'uncertain'); assert.equal(job.coverage.pending, 1); assert.equal(job.coverage.excluded, 0);
  assert.deepEqual(job.exploration.gaps, ['依赖接口范围不确定']);
});

test('候选分页逐批判断，不能忽略下一组候选而宣称收敛；每批最多10篇', async t => {
  const urls = Array.from({ length: 85 }, (_, i) => rootUrl + '-' + i), sizes = [], fetched = [];
  const f = await fixture(t, {
    fetchDocument: async url => { fetched.push(url); return { title: url, content: url === rootUrl ? urls.map((u, i) => `[链接${i}](${u})`).join('\n') : content }; },
    exploreGenerate: async ({ context }) => {
      sizes.push(context.candidates.length);
      const selected = context.candidates.filter(d => Number(d.url.split('-').at(-1)) >= 80);
      return { stop: !selected.length, reason: '只需要最后一组的相关文档', gaps: [], selected: selected.map(d => ({ id: d.id, reason: '正文关联入口' })),
        excluded: context.candidates.filter(d => !selected.includes(d)).map(d => ({ id: d.id, category: 'navigation', reason: '明确通用导航' })) };
    },
  });
  const id = (await f.service.create({ featureName: '新特性', url: rootUrl })).id;
  const job = await terminal(f.service, id);
  assert.deepEqual(sizes, [80, 5]); assert.equal(fetched.length, 6);
  assert.equal(job.exploration.stop, 'converged'); assert.equal(job.coverage.excluded, 80);
});

test('长链探索受轮数限制；暂停规划不抓取下一批，重启可恢复', async t => {
  const f = await fixture(t, { fetchDocument: async url => {
    const i = url === rootUrl ? 0 : Number(url.split('-').at(-1));
    return { title: url, content: `[下一篇](${rootUrl}-${i + 1})` };
  } });
  let id = (await f.service.create({ featureName: '新特性', url: rootUrl, limits: { maxDepth: 20, pageBudget: 500 } })).id;
  let job = await terminal(f.service, id);
  assert.equal(job.exploration.stop, 'rounds'); assert.equal(job.exploration.fetched, 20);
  let start;
  const ready = new Promise(resolve => start = resolve), fetched = [];
  const g = await fixture(t, { fetchDocument: async url => { fetched.push(url); return { title: url, content: `[API](${apiUrl})` }; },
    exploreGenerate: async ({ signal }) => { start(); return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('已取消')), { once: true })); },
  });
  id = (await g.service.create({ featureName: '新特性', url: rootUrl })).id;
  await ready; await g.service.cancel(id); job = await terminal(g.service, id);
  assert.equal(job.status, 'cancelled'); assert.deepEqual(fetched, [rootUrl]);
  await g.service.shutdown(); const reopened = await g.create();
  assert.equal(reopened.get(id).documents.find(d => d.url === rootUrl).status, 'read');
  assert.equal(reopened.get(id).stage, 'explore');
});

test('探索时限会中断模型调用并保存范围，不自动排除尚未读取项', async t => {
  let start;
  const ready = new Promise(resolve => start = resolve);
  const f = await fixture(t, { fetchDocument: async () => ({ title: '指南', content: `[API](${apiUrl})` }),
    exploreGenerate: async ({ signal }) => { start(); return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('超时中断')), { once: true })); },
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const id = (await f.service.create({ featureName: '新特性', url: rootUrl })).id;
  await ready; t.mock.timers.tick(30 * 60 * 1000);
  for (let i = 0; i < 200 && f.service.get(id).status !== 'scope_review'; i++) await new Promise(resolve => setImmediate(resolve));
  const job = f.service.get(id);
  assert.equal(job.status, 'scope_review'); assert.equal(job.exploration.stop, 'time');
  assert.equal(job.documents.find(d => d.url === apiUrl).status, 'pending');
  assert.equal(job.documents.find(d => d.url === apiUrl).included, true);
});

test('最后一批已读后重新评估覆盖缺口，避免沿用读取前的过期缺口', async t => {
  let finalReviews = 0;
  const f = await fixture(t, {
    fetchDocument: async url => ({ title: url, content: url === rootUrl ? `[API](${apiUrl})` : content }),
    exploreGenerate: async ({ context }) => {
      if (!context.candidates.length) {
        finalReviews++; assert.equal(context.documents.length, 2); assert.equal(context.maxSelected, 0);
        return { stop: true, reason: '最后一批已补齐事件接口，暂无继续读取的相关链接', gaps: [], selected: [], excluded: [] };
      }
      return { stop: false, reason: '尚缺事件API', gaps: ['事件接口'], selected: context.candidates.map(d => ({ id: d.id, reason: '补齐事件接口' })), excluded: [] };
    },
  });
  const id = (await f.service.create({ featureName: '新特性', url: rootUrl })).id;
  const job = await terminal(f.service, id);
  assert.equal(finalReviews, 1); assert.equal(job.exploration.stop, 'converged'); assert.deepEqual(job.exploration.gaps, []);
});


test('等待范围确认可取消接入，保留记录并拒绝继续、确认和应用；重启仍为已取消', async t => {
  const f = await fixture(t);
  const id = (await f.service.create({ featureName: '新特性', url: rootUrl })).id;
  const before = await terminal(f.service, id);
  let job = await f.service.abandon(id);
  if (job.status === 'abandoning') job = await terminal(f.service, id);
  assert.equal(job.status, 'abandoned'); assert.equal(job.documents.length, before.documents.length);
  for (const action of ['discover', 'retry', 'confirm', 'apply']) await assert.rejects(f.service[action](id, {}), /已取消/);
  assert.equal((await f.service.abandon(id)).status, 'abandoned');
  await f.service.shutdown();
  const reopened = await f.create(); assert.equal(reopened.get(id).status, 'abandoned');
  // A restart during cancellation must not turn the record back into a resumable task.
  await reopened.shutdown();
  const file = path.join(f.dataRoot, 'capability-onboarding', id, 'job.json');
  const saved = JSON.parse(await readFile(file, 'utf8')); saved.status = 'abandoning'; await writeFile(file, JSON.stringify(saved));
  const recovered = await f.create(); assert.equal(recovered.get(id).status, 'abandoned');
});

test('执行筛选时取消会终止模型，不再探索；取消完成后可新建任务', async t => {
  let start, first = true, aborted = false;
  const ready = new Promise(resolve => start = resolve), fetches = [];
  const f = await fixture(t, { fetchDocument: async url => { fetches.push(url); return { title: '入口', content: `[下一篇](${apiUrl})` }; },
    filterGenerate: async ({ context, signal }) => {
      if (!first) return { decisions: context.documents.map(d => ({ id:d.id, category:'core', reason:'直接相关' })) };
      start(); return new Promise((resolve, reject) => signal.addEventListener('abort', () => { aborted = true; reject(new Error('已取消')); }, { once: true }));
    },
  });
  const id = (await f.service.create({ featureName: '新特性', url: rootUrl })).id;
  await ready; await f.service.abandon(id);
  const job = await terminal(f.service, id);
  assert.equal(job.status, 'abandoned'); assert.equal(aborted, true); assert.deepEqual(fetches, [rootUrl]);
  assert.equal(job.error, ''); assert.ok(job.abandonedAt);
  first = false;
  const next = await f.service.create({ featureName: '另一个特性', url: rootUrl });
  assert.equal((await terminal(f.service, next.id)).status, 'scope_review');
});

test('取消等待应用的草稿不改动能力包，已应用任务不可取消', async t => {
  const f = await fixture(t);
  let id = (await f.service.create({ featureName: '新特性', url: rootUrl })).id;
  assert.equal((await confirm(f.service, id)).status, 'awaiting_apply');
  const hash = filesHash(await engineFiles(f.engineRoot));
  assert.equal((await f.service.abandon(id)).status, 'abandoned');
  assert.equal(filesHash(await engineFiles(f.engineRoot)), hash);
  id = (await f.service.create({ featureName: '新特性', url: rootUrl })).id;
  await confirm(f.service, id); await apply(f.service, id);
  await assert.rejects(f.service.abandon(id), /已应用/);
});


test('模型选择继续时可跨多层页面发现相关资料，页面排除不阻断后续链接', async t => {
  const index = rootUrl + '-related', module = rootUrl + '-detail', body = rootUrl + '-evidence', fetched = [];
  const next = new Map([[rootUrl,index],[index,module],[module,body]]);
  const f = await fixture(t, {
    fetchDocument: async url => { fetched.push(url); return {title:url, content: next.has(url) ? `[相关资料](${next.get(url)})` : '与目标相关的具体约束和使用说明'}; },
    filterGenerate: async ({context}) => ({ decisions:context.documents.map(d => ({id:d.id,category:d.url === body?'core':'navigation',reason:d.url===body?'目标相关正文':'当前页面不纳入，仅用作发现资料'})) }),
    exploreGenerate: async ({context}) => ({stop:false,reason:'依据上下文继续寻找与目标相关的说明',gaps:[],selected:context.candidates.map(d=>({id:d.id,reason:'该链接可能补齐当前覆盖缺口'})),excluded:[]}),
  });
  const id = (await f.service.create({featureName:'企业设备管理',url:rootUrl})).id;
  const job = await terminal(f.service,id);
  assert.deepEqual(fetched,[rootUrl,index,module,body]);
  assert.equal(job.documents.find(d=>d.url===index).included,false);
  assert.equal(job.documents.find(d=>d.url===body).included,true);
  assert.equal(job.documents.find(d=>d.url===body).depth,3);
  assert.equal(job.exploration.stop,'converged');
});

test('用户导航入口只用于发现，通用资料默认排除，1002字摘要不阻断后续筛选；人工纳入可覆盖', async t => {
  const generic = rootUrl + '-generic';
  const f = await fixture(t, {
    fetchDocument: async url => ({title:url,content:url===rootUrl?`[实质资料](${apiUrl}) [通用资料](${generic})`:content}),
    filterGenerate: async ({context}) => {
      assert.equal(context.screeningPolicy,'strong-relevance-v2');
      return {decisions:context.documents.map(d=>({id:d.id,category:d.url===rootUrl?'navigation':d.url===generic?'generic':'core',reason:'依据页面主体判断相关性',summary:'摘'.repeat(1002)}))};
    },
  });
  const id=(await f.service.create({featureName:'新特性',url:rootUrl})).id;
  let job=await terminal(f.service,id);
  assert.equal(job.filterWarning,''); assert.equal(job.exploration.stop,'converged');
  assert.equal(job.documents.find(d=>d.url===rootUrl).included,false);
  assert.equal(job.documents.find(d=>d.url===generic).included,false);
  assert.equal(job.documents.find(d=>d.url===apiUrl).included,true);
  assert.equal(job.coverage.included,1); assert.ok(job.logs.some(l=>l.message.includes('摘要已截短')));
  const documents=job.documents.map(d=>({url:d.url,role:d.role,included:d.url===generic?true:d.included,reason:d.url===generic?'':d.reason}));
  await f.service.discover(id,{revision:job.scopeRevision,documents}); job=await terminal(f.service,id);
  assert.equal(job.documents.find(d=>d.url===generic).included,true);
  assert.equal(job.documents.find(d=>d.url===generic).manualSelection,true);
});

test('链接上下文明确信息足够时直接排除通用资料，不抓取扩展也不一律待判断', async t => {
  const generic=rootUrl+'-generic', fetched=[];
  const f=await fixture(t,{
    fetchDocument:async url=>{fetched.push(url);return{title:url,content:`[通用基础资料](${generic})`};},
    exploreGenerate:async({context})=>({stop:true,reason:'该入口仅为通用前置知识',gaps:[],selected:[],excluded:context.candidates.map(d=>({id:d.id,category:'generic',reason:'适用于多个特性，不含目标特有说明'}))}),
  });
  const id=(await f.service.create({featureName:'新特性',url:rootUrl})).id;
  const job=await terminal(f.service,id);
  assert.deepEqual(fetched,[rootUrl]); assert.equal(job.documents.find(d=>d.url===generic).included,false);
  assert.equal(job.exploration.stop,'converged');
});

test('筛选中断的清单不能被当成完成范围直接确认', async t => {
  const f=await fixture(t,{filterGenerate:async()=>({decisions:[]})});
  const id=(await f.service.create({featureName:'新特性',url:rootUrl})).id;
  const job=await terminal(f.service,id);
  await assert.rejects(f.service.confirm(id,{revision:job.scopeRevision,documents:job.documents}),/筛选尚未完成/);
});

test('确认范围时手动排除无需填写原因，自动记录明确用户选择', async t => {
  const f=await fixture(t,{fetchDocument:async url=>({title:url,content:url===rootUrl?`[相关API](${apiUrl})`:content})});
  const id=(await f.service.create({featureName:'新特性',url:rootUrl})).id;
  const job=await confirm(f.service,id,docs=>docs.map(d=>({...d,included:d.url!==apiUrl,reason:''})));
  assert.equal(job.status,'awaiting_apply',job.error);
  const excluded=job.documents.find(d=>d.url===apiUrl);
  assert.equal(excluded.reason,'用户选择本次不纳入此文档'); assert.equal(excluded.manualSelection,true);
});

test('继续筛选时空原因沿用模型排除依据，不误标人工选择；兼容旧记录缺少reason', async t => {
  const f=await fixture(t,{
    fetchDocument:async url=>({title:url,content:url===rootUrl?`[通用资料](${apiUrl})`:content}),
    filterGenerate:async({context})=>({decisions:context.documents.map(d=>({id:d.id,category:d.url===apiUrl?'generic':'core',reason:d.url===apiUrl?'通用知识，与目标无强相关内容':'直接相关'}))}),
  });
  const id=(await f.service.create({featureName:'新特性',url:rootUrl})).id;
  let job=await terminal(f.service,id); await f.service.shutdown();
  const file=path.join(f.dataRoot,'capability-onboarding',id,'job.json');
  const saved=JSON.parse(await readFile(file,'utf8')); saved.documents.find(d=>d.url===apiUrl).reason=''; await writeFile(file,JSON.stringify(saved));
  const reopened=await f.create();
  await reopened.discover(id,{documents:job.documents.map(d=>({url:d.url,role:d.role,included:d.included,reason:''}))});
  job=await terminal(reopened,id);
  const excluded=job.documents.find(d=>d.url===apiUrl);
  assert.equal(excluded.reason,'通用知识，与目标无强相关内容'); assert.equal(excluded.manualSelection,false);
});

test('按缺口补读保持同篇约束并隔离不同文档，生成保留摘要与补充依据',async t=>{
  const first='仅允许已激活的管理应用调用。',later='所有操作还需满足设备版本约束。';
  const source=`# 功能指南\n\n${first}\n\n## 功能一\n\n`+'说明。'.repeat(11000)+`\n\n## 功能二\n\n${later}\n\n`+'内容。'.repeat(11000)+`\n\n[相关API](${apiUrl})`;
  let rootCalls=0,finalChecked=false;
  const f=await fixture(t,{
    modelGenerate:requestParts,
    fetchDocument:async url=>({title:url===rootUrl?'指南':'API',content:url===rootUrl?source:content}),
    generate:async({context})=>{
      if(context.phase==='analyze'){
        if(context.documentUrl===rootUrl){
          rootCalls++;
          assert.ok(context.documents.every(d=>d.sectionPath.length&&d.documentContext.outline.length));
          if(rootCalls>1)assert.ok(context.globalConstraints.some(c=>c.quote===first));
          const globalConstraints=[{text:'仅管理应用调用',quote:first}];
          if(context.documents.some(d=>d.content.includes(later)))globalConstraints.push({text:'全篇设备版本约束',quote:later});
          return {...analysis(context),globalConstraints};
        }
        assert.deepEqual(context.globalConstraints,[],'不同文档约束不得串用');
        return analysis(context);
      }
      if(context.contract){
        finalChecked=true;
        assert.ok(context.analyses.length>2);
        assert.ok(context.analyses.every(a=>a.url&&a.coveredParts.length));
        return output();
      }
      return analysis(context);
    },
  });
  const id=(await f.service.create({featureName:'新特性',url:rootUrl})).id;
  const job=await confirm(f.service,id);
  assert.equal(job.status,'awaiting_apply',job.error);
  assert.ok(rootCalls>1&&finalChecked);
  assert.equal(job.modeling.readParts,rootCalls+1);
});

test('仅已取消的接入任务可删除，清理本次目录且重启后不再出现',async t=>{
 const f=await fixture(t);
 const id=(await f.service.create({featureName:'新特性',url:rootUrl})).id;await terminal(f.service,id);
 await assert.rejects(f.service.remove(id),/仅可删除已取消/);
 await f.service.abandon(id);assert.equal(f.service.get(id).status,'abandoned');
 const other=(await f.service.create({featureName:'另一特性',url:apiUrl})).id;await terminal(f.service,other);
 const before=await filesHash(await engineFiles(f.engineRoot));
 assert.deepEqual(await f.service.remove(id),{deleted:true});
 assert.throws(()=>f.service.get(id),/不存在/);assert.ok(f.service.list().every(j=>j.id!==id));
 await assert.rejects(readFile(path.join(f.dataRoot,'capability-onboarding',id,'job.json')),{code:'ENOENT'});
 assert.equal(await filesHash(await engineFiles(f.engineRoot)),before);assert.equal(f.service.get(other).id,other);
 await f.service.shutdown();const reopened=await f.create();assert.throws(()=>reopened.get(id),/不存在/);assert.equal(reopened.get(other).id,other);
 await assert.rejects(reopened.remove('../engine'),/不存在/);
});

test('小能力包完整输出截断自动切换分件，仍通过原契约并可应用',async t=>{
 let fullCalls=0;
 const f=await fixture(t,{generate:async({context})=>{
  if(context.contract){fullCalls++;throw Object.assign(new Error('模型输出截断'),{codeCategory:'output_limit'});}
  return analysis(context);
 }});
 const id=(await f.service.create({featureName:'新特性',url:rootUrl})).id;
 const job=await confirm(f.service,id);assert.equal(job.status,'awaiting_apply',job.error);
 assert.equal(fullCalls,1);assert.equal(job.generation.mode,'parts');assert.ok(job.generation.completedUnits>=4);
 assert.equal(job.modeling.readParts,0);assert.equal(job.validation.ok,true);
 const done=await apply(f.service,id);assert.equal(done.status,'done');
});
