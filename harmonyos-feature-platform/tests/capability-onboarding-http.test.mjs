import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createApp } from '../lib/server.mjs';
import { engineFiles } from '../lib/capability-versions.mjs';

test('能力中心自动接入HTTP接口支持创建、进度、补充后应用并动态显示，拒绝跨来源请求', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'onboard-http-'));
  let server;
  t.after(async () => { if (server) { await server.executor.shutdown(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); } await rm(root, { recursive: true, force: true }); });
  const engineRoot = path.join(root, 'engine'), url = 'https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/new-feature';
  for (const file of await engineFiles(new URL('../engine', import.meta.url).pathname)) { const target = path.join(engineRoot, file.name); await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, file.data); }
  server = await createApp({ engineRoot, dataRoot: path.join(root, 'data'), staticRoot: new URL('../dist', import.meta.url).pathname,
    executorOptions: { resolveExecutable: async () => { throw new Error('测试不调用真实模型'); } },
    onboardingOptions: {
      fetchDocument: async () => ({ title: '新特性', content: '这是本次官网读取的原文证据，用于生成新能力包与验证来源。' }),
      generate: async ({ context }) => {
        if (context.phase === 'model') return {ready:true,documentIds:context.documents.map(d=>d.id),notes:'结构已就绪',gaps:[]};
        if (context.phase === 'filter') return { decisions: context.documents.map(d => ({ id: d.id, category: 'core', reason: '正文直接相关' })) };
        if (context.phase === 'analyze') return {coveredParts:context.documents.map(d=>d.id),notes:'全部分片分析完成'};
        if (!context.replies.length) return { question: '需要哪种效果？' };
        const scenarios = JSON.parse(await readFile(new URL('../engine/capabilities/float-view/scenarios.json', import.meta.url), 'utf8'));
        scenarios.featureId = 'http-new'; scenarios.scenarios = scenarios.scenarios.slice(0, 1);
        delete scenarios.reviewDocuments; // 新能力未配置清单时仍支持提供资料审查。
        scenarios.entryPoints = [{ snapshotId: 'new', title: '新特性', officialUrl: url }]; scenarios.scenarios[0].sources = ['new'];
        return { feature: { id: 'http-new', displayName: 'HTTP新特性', aliases: [] }, scenarios, routing: '', evidence: [{ url, excerpt: context.documents[0].content }] };
      },
    } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/capabilities`;
  const post = (endpoint, body, headers = {}) => fetch(base + endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  assert.equal((await post('/onboarding', { url: 'https://example.com' })).status, 400);
  assert.equal((await post('/onboarding', { url }, { Origin: 'https://example.com' })).status, 403);
  const created = await post('/onboarding', { url, featureName:'HTTP新特性', model: 'test/model' }); assert.equal(created.status, 202);
  const job = await created.json();
  async function waitFor(status) {
    for (let i = 0; i < 500; i++) { const current = await (await fetch(base + '/onboarding/' + job.id)).json(); if (current.status === status) return current; if (current.status === 'failed') assert.fail(current.error); await new Promise(resolve => setTimeout(resolve, 15)); }
    assert.fail('任务未结束');
  }
  const scope = await waitFor('scope_review');
  assert.equal((await post('/onboarding/' + job.id + '/confirm', { revision: scope.scopeRevision - 1, documents: scope.documents })).status,409);
  assert.equal((await post('/onboarding/' + job.id + '/confirm', { revision: scope.scopeRevision, documents: scope.documents })).status,202);
  await waitFor('waiting');
  assert.equal((await post('/onboarding/' + job.id + '/retry', {})).status, 400);
  assert.equal((await post('/onboarding/' + job.id + '/retry', { reply: '按钮效果' })).status, 202);
  const candidate = await waitFor('awaiting_apply');
  assert.equal((await post('/onboarding/' + job.id + '/apply', { revision: candidate.draftRevision }, { Origin:'https://example.com' })).status,403);
  assert.equal((await post('/onboarding/' + job.id + '/apply', { revision: candidate.draftRevision })).status,202);
  await waitFor('done');
  const capabilities = await (await fetch(base)).json();
  assert.equal(capabilities.features.find(feature => feature.id === 'http-new').packageVersion, '1.0.0');
  assert.equal((await (await fetch(base + '/onboarding')).json()).jobs.length, 1);
  assert.equal((await post('/onboarding/' + job.id + '/abandon', {})).status, 409);
  const second = await (await post('/onboarding', { url, featureName:'待取消接入', model:'test/model' })).json();
  assert.equal((await post('/onboarding/' + second.id + '/abandon', {}, { Origin:'https://example.com' })).status, 403);
  assert.equal((await post('/onboarding/' + second.id + '/abandon', {})).status, 200);
  let abandoned;
  for (let i=0;i<100;i++) {
    abandoned=await (await fetch(base+'/onboarding/'+second.id)).json();
    if(abandoned.status==='abandoned')break;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.equal(abandoned.status,'abandoned');
  assert.equal((await post('/onboarding/'+second.id+'/retry',{})).status,409);
  assert.equal((await post('/onboarding/'+job.id+'/delete',{})).status,409);
  assert.equal((await post('/onboarding/'+second.id+'/delete',{}, {Origin:'https://example.com'})).status,403);
  assert.equal((await post('/onboarding/'+second.id+'/delete',{})).status,200);
  assert.equal((await fetch(base+'/onboarding/'+second.id)).status,404);
  assert.equal((await (await fetch(base+'/onboarding')).json()).jobs.length,1);
  assert.equal((await fetch(base + '/onboarding/invalid')).status, 404);
});
