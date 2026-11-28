import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, realpath, access } from 'node:fs/promises';
import path from 'node:path';
import { taskModelDefaults } from '../lib/model-config.mjs';
import os from 'node:os';
import { createApp } from '../lib/server.mjs';

async function fixture(t, modelCatalogOptions = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'harmony-server-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const engineRoot = path.join(root, 'engine'),
    staticRoot = path.join(root, 'dist'),
    dataRoot = path.join(root, 'data');
  await mkdir(path.join(engineRoot, 'capabilities'), { recursive: true });
  await mkdir(staticRoot);
  await writeFile(path.join(staticRoot, 'index.html'), '<!doctype html><title>test</title>');
  await writeFile(
    path.join(engineRoot, 'capabilities/registry.json'),
    JSON.stringify({
      features: [{ id: 'demo', displayName: '测试特性', status: 'ready', scenarios: 'capabilities/demo.json' }],
    }),
  );
  await writeFile(
    path.join(engineRoot, 'capabilities/demo.json'),
    JSON.stringify({ featureId: 'demo', scenarios: [{ id: 'S1', displayName: '测试场景' }] }),
  );
  const config = {
    engineRoot,
    staticRoot,
    dataRoot,
    modelCatalogOptions,
    executorOptions: {
      resolveExecutable: async () => {
        throw Object.assign(new Error('测试未配置执行器'), { status: 409 });
      },
    },
  };
  let server;
  async function start() {
    server = await createApp(config);
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    return `http://127.0.0.1:${server.address().port}`;
  }
  async function stop() {
    if (server?.listening) {
      await server.executor.shutdown();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }
  t.after(stop);
  let base = await start();
  async function api(url, method = 'GET', body) {
    const response = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  }
  return {
    api,
    config,
    root,
    dataRoot,
    get base() {
      return base;
    },
    restart: async () => {
      await stop();
      base = await start();
    },
  };
}

test('第二个服务实例在初始化执行器前被拒绝，不改写已有任务，关闭后可重启', async t => {
  const f = await fixture(t);
  const created = await f.api('/api/tasks', 'POST', { name: '独占目录', mode: 'review', goal: '检查目录锁' });
  assert.equal(created.status, 201);
  const before = await readFile(path.join(f.dataRoot, 'state.json'), 'utf8');
  await assert.rejects(createApp(f.config), { code: 'DATA_DIRECTORY_LOCKED' });
  assert.equal(await readFile(path.join(f.dataRoot, 'state.json'), 'utf8'), before);
  assert.equal((await f.api('/api/tasks/' + created.data.id)).status, 200);
  await f.restart();
  assert.equal((await f.api('/api/tasks/' + created.data.id)).status, 200);
});

test('服务初始化失败会关闭执行器并释放数据目录锁', async t => {
  const f = await fixture(t), dataRoot = path.join(f.root, 'failed-start');
  await assert.rejects(createApp({ ...f.config, dataRoot, staticRoot: path.join(f.root, 'missing-static') }), /ENOENT/);
  const recovered = await createApp({ ...f.config, dataRoot });
  await recovered.executor.shutdown();
  // shutdown is idempotent, including releasing the store lock.
  await recovered.executor.shutdown();
  const reopened = await createApp({ ...f.config, dataRoot });
  await reopened.executor.shutdown();
});

test('损坏的接入历史不阻断服务重启，任务接口可用且可查询隔离记录', async t => {
  const f=await fixture(t), id='ON-00000000-0000-0000-0000-000000000001';
  const directory=path.join(f.dataRoot,'capability-onboarding',id);
  await mkdir(directory,{recursive:true});
  const file=path.join(directory,'job.json'); await writeFile(file,'broken-original');
  await f.restart();
  assert.equal((await f.api('/api/health')).status,200);
  const response=await f.api('/api/capabilities/onboarding/'+id);
  assert.equal(response.status,200); assert.equal(response.data.status,'unreadable');
  assert.ok((await f.api('/api/capabilities/onboarding')).data.jobs.some(job=>job.id===id));
  assert.equal((await f.api('/api/capabilities/onboarding/'+id+'/retry','POST',{})).status,409);
  assert.equal((await f.api('/api/tasks','POST',{name:'隔离后新任务',mode:'review',goal:'检查'})).status,201);
  assert.equal(await readFile(file,'utf8'),'broken-original');
});

test('可选资料审查、设置与任务持久化，取消和未接入执行器的行为', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.api('/api/health')).data.executorConnected, false);
  const meta = await f.api('/api/meta');
  assert.equal(meta.status, 200);
  assert.deepEqual(
    meta.data.stages.review.map((stage) => stage.name),
    ['资料准备', '质量审查', '证据核验', '报告交付'],
  );
  assert.deepEqual(
    meta.data.stages.development.map((stage) => stage.name),
    ['场景解析', '官网冻结', '判据提取', '代码实施', '构建运行', '报告交付'],
  );
  assert.equal(meta.data.settingsDefaults.backend, 'OpenCode');
  assert.deepEqual(meta.data.settingsOptions.concurrency, ['1', '2', '3']);
  assert.ok(meta.data.models.choices.length >= 1 && meta.data.models.defaults.review);
  const created = await f.api('/api/tasks', 'POST', {
    mode: 'review',
    name: '无资料审查',
    goal: '检查描述中的约束',
    sourceType: 'url',
    source: '',
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.sourceType, 'none');
  assert.equal(created.data.status, 'pending');
  assert.deepEqual(created.data.artifacts, []);
  assert.equal(
    (await f.api('/api/settings', 'PUT', { backend: 'Claude Code', sdk: '/sdk', output: '/delivery', concurrency: 2 }))
      .status,
    400,
  );
  const settings = await f.api('/api/settings', 'PUT', {
    backend: 'OpenCode',
    sdk: '/sdk',
    output: '/delivery',
    concurrency: 2,
  });
  assert.equal(settings.status, 200);
  await f.restart();
  assert.equal((await f.api('/api/settings')).data.backend, 'OpenCode');
  assert.equal((await f.api('/api/tasks')).data.tasks[0].id, created.data.id);
  assert.equal((await f.api(`/api/tasks/${created.data.id}/run`, 'POST')).status, 400);
  assert.equal((await f.api(`/api/tasks/${created.data.id}/cancel`, 'POST')).data.status, 'cancelled');
  assert.equal((await f.api(`/api/tasks/${created.data.id}/cancel`, 'POST')).status, 200);
  await f.restart();
  assert.equal((await f.api(`/api/tasks/${created.data.id}`)).data.status, 'cancelled');
});
test('上传真实文档并关联任务，重启后下载内容不变', async (t) => {
  const f = await fixture(t),
    text = '# 资料\n审查正文';
  const response = await fetch(f.base + '/api/uploads', {
    method: 'POST',
    headers: { 'X-File-Name': encodeURIComponent('技术资料.md') },
    body: text,
  });
  assert.equal(response.status, 201);
  const uploaded = await response.json();
  const task = await f.api('/api/tasks', 'POST', {
    mode: 'review',
    name: '资料审查',
    goal: '检查技术资料',
    sourceType: 'upload',
    uploadId: uploaded.id,
  });
  assert.equal(task.status, 201);
  assert.equal(task.data.source, '技术资料.md');
  await f.restart();
  const downloaded = await fetch(f.base + '/api/uploads/' + uploaded.id);
  assert.equal(await downloaded.text(), text);
  assert.match(downloaded.headers.get('content-disposition'), /^attachment/);
  assert.equal(
    (
      await f.api('/api/tasks', 'POST', {
        mode: 'review',
        name: '缺失文件',
        goal: '审查',
        sourceType: 'upload',
        uploadId: 'missing',
      })
    ).status,
    400,
  );
  const bad = await fetch(f.base + '/api/uploads', {
    method: 'POST',
    headers: { 'X-File-Name': '..%2Fsecret.md' },
    body: 'text',
  });
  assert.equal(bad.status, 400);
});
test('后端重新校验开发场景与路径，拒绝跨来源写入', async (t) => {
  const f = await fixture(t),
    input = { name: '开发', goal: '验证特性', mode: 'development', feature: 'demo', scenarios: ['S1'], target: 'demo' };
  assert.equal((await f.api('/api/tasks', 'POST', input)).status, 201);
  assert.equal((await f.api('/api/tasks', 'POST', { ...input, scenarios: ['unregistered'] })).status, 400);
  assert.equal((await f.api('/api/tasks', 'POST', { ...input, target: 'existing', project: 'relative' })).status, 400);
  assert.equal(
    (
      await f.api('/api/tasks', 'POST', {
        mode: 'review',
        name: '审查',
        goal: '审查',
        sourceType: 'url',
        source: 'https://example.com',
      })
    ).status,
    400,
  );
  const cross = await fetch(f.base + '/api/tasks', {
    method: 'POST',
    headers: { Origin: 'https://example.com', 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  assert.equal(cross.status, 403);
  const invalid = await f.api('/api/settings', 'PUT', { apiKey: 'secret' });
  assert.equal(invalid.status, 400);
  const page = await fetch(f.base + '/');
  assert.equal(page.status, 200);
});
test('并发创建不会丢失任务；损坏数据不被覆盖', async (t) => {
  const f = await fixture(t);
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      f.api('/api/tasks', 'POST', { mode: 'review', name: '任务' + i, goal: '审查' }),
    ),
  );
  assert.ok(results.every((r) => r.status === 201));
  assert.equal((await f.api('/api/tasks')).data.tasks.length, 10);
  await f.restart();
  assert.equal((await f.api('/api/tasks')).data.tasks.length, 10);
  const bad = path.join(f.root, 'broken');
  await mkdir(bad);
  await writeFile(path.join(bad, 'state.json'), '{broken');
  await assert.rejects(createApp({ engineRoot: f.root, staticRoot: f.root, dataRoot: bad }), /损坏/);
  assert.equal(await readFile(path.join(bad, 'state.json'), 'utf8'), '{broken');
});

test('上传体积限制返回 413，服务继续可用', async (t) => {
  const f = await fixture(t);
  const boundary = await fetch(f.base + '/api/uploads', {
    method:'POST', headers:{'X-File-Name':'boundary.txt'}, body:Buffer.alloc(1024 * 1024,65),
  });
  assert.equal(boundary.status,201);
  const response = await fetch(f.base + '/api/uploads', {
    method: 'POST',
    headers: { 'X-File-Name': 'large.txt' },
    body: Buffer.alloc(1024 * 1024 + 1, 65),
  });
  assert.equal(response.status, 413);
  assert.match((await response.json()).error,/1 MiB/);
  assert.equal(JSON.parse(await readFile(path.join(f.dataRoot,'state.json'),'utf8')).uploads.length,1);
  assert.equal((await f.api('/api/health')).status, 200);
});
test('批量取消、批量删除与单个删除', async (t) => {
  const f = await fixture(t);
  const one = await f.api('/api/tasks', 'POST', { mode: 'review', name: '批量一', goal: '审查' });
  const two = await f.api('/api/tasks', 'POST', { mode: 'review', name: '批量二', goal: '审查' });
  const three = await f.api('/api/tasks', 'POST', { mode: 'review', name: '批量三', goal: '审查' });
  assert.equal(one.status, 201);
  assert.equal(two.status, 201);
  assert.equal(three.status, 201);
  assert.equal((await f.api('/api/tasks/batch-cancel', 'POST', { ids: [] })).status, 400);
  assert.equal((await f.api('/api/tasks/batch-cancel', 'POST', { ids: 'HE-x' })).status, 400);
  assert.equal((await f.api('/api/tasks/batch-delete', 'POST', {})).status, 400);
  assert.equal((await f.api('/api/tasks/batch-cancel', 'GET')).status, 404);
  const cancelled = await f.api('/api/tasks/batch-cancel', 'POST', { ids: [one.data.id, 'HE-missing', one.data.id] });
  assert.equal(cancelled.status, 200);
  assert.deepEqual(cancelled.data.results, [
    { id: one.data.id, ok: true, status: 'cancelled' },
    { id: 'HE-missing', ok: false, error: '任务不存在' },
  ]);
  const deleted = await f.api('/api/tasks/batch-delete', 'POST', { ids: [one.data.id, two.data.id] });
  assert.equal(deleted.status, 200);
  assert.deepEqual(deleted.data.results, [
    { id: one.data.id, ok: true, removed: true },
    { id: two.data.id, ok: true, removed: true },
  ]);
  assert.deepEqual(
    (await f.api('/api/tasks')).data.tasks.map((t) => t.id),
    [three.data.id],
  );
  assert.equal((await f.api(`/api/tasks/${three.data.id}`, 'DELETE')).status, 200);
  assert.equal((await f.api(`/api/tasks/${three.data.id}`, 'DELETE')).status, 404);
  assert.equal((await f.api('/api/tasks')).data.tasks.length, 0);
  await f.restart();
  assert.equal((await f.api('/api/tasks')).data.tasks.length, 0);
});

test('运行前检查返回阻断项，开始执行保存分类错误；未运行任务不能暂停', async (t) => {
  const f = await fixture(t);
  const task = (await f.api('/api/tasks', 'POST', { mode: 'review', name: '检查', goal: 'test' })).data;
  const check = await f.api('/api/tasks/' + task.id + '/preflight');
  assert.equal(check.status, 200);
  assert.equal(check.data.ok, false);
  assert.ok(check.data.checks.some((c) => c.name === 'OpenCode CLI' && c.status === 'error'));
  assert.equal((await f.api('/api/tasks/' + task.id + '/run', 'POST')).status, 400);
  assert.equal((await f.api('/api/tasks/' + task.id)).data.errorInfo.code, 'preflight');
  assert.equal((await f.api('/api/tasks/' + task.id + '/pause', 'POST')).status, 409);
});

test('能力版本接口与重启标志通过拆分后的任务路由校验', async (t) => {
  const f = await fixture(t);
  assert.deepEqual((await f.api('/api/capabilities/versions')).data.versions, []);
  const capability = (await f.api('/api/capabilities')).data.features[0];
  assert.equal(capability.packageVersion, null);
  assert.equal(capability.schemaVersion, '1.0');
  assert.match(capability.packageHash, /^[a-f0-9]{64}$/);
  const task = (await f.api('/api/tasks', 'POST', { mode: 'review', name: 'route', goal: 'test' })).data;
  assert.equal((await f.api('/api/tasks/' + task.id + '/run', 'POST', { restart: 'yes' })).status, 400);
  assert.equal((await f.api('/api/tasks/' + task.id + '/run', 'POST', { upgradeVerification: 'yes' })).status, 400);
  assert.equal((await f.api('/api/tasks/' + task.id + '/run', 'POST', { upgradeVerification: true })).status, 400);
  const file=path.join(f.dataRoot,'state.json');
  const state=JSON.parse(await readFile(file,'utf8'));
  const old={engineHash:'a'.repeat(64),createdAt:'2026-01-01T00:00:00.000Z',features:[{id:'demo',packageVersion:null}]};
  const current={...old,engineHash:'b'.repeat(64),createdAt:'2026-01-02T00:00:00.000Z'};
  Object.assign(state.tasks.find(item=>item.id===task.id),{capabilityBinding:current,executions:[{capabilityBinding:old},{capabilityBinding:current}]});
  await writeFile(file,JSON.stringify(state));
  await f.restart();
  assert.deepEqual((await f.api('/api/capabilities/versions')).data.versions,[current,old]);
  await assert.rejects(access(path.join(f.dataRoot,'engines')),{code:'ENOENT'});
});

test('Express 请求解析错误统一返回 JSON，失败后服务仍可用', async (t) => {
  const f = await fixture(t);
  for (const [content, type, status] of [
    ['{', 'application/json', 400],
    ['[]', 'application/json', 400],
    ['null', 'application/json', 400],
    ['{}', 'text/plain', 415],
    ['{"name":"' + 'x'.repeat(1024 * 1024) + '"}', 'application/json', 413],
  ]) {
    const response = await fetch(f.base + '/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': type },
      body: content,
    });
    assert.equal(response.status, status);
    assert.match(response.headers.get('content-type'), /application\/json/);
    assert.ok((await response.json()).error);
    assert.equal(response.headers.get('x-powered-by'), null);
  }
  assert.equal((await f.api('/api/health')).status, 200);
  const missing = await fetch(f.base + '/api/missing');
  assert.equal(missing.status, 404);
  assert.match(missing.headers.get('content-type'), /application\/json/);
});

test('Express 静态页面保留无缓存、HEAD 及本地来源限制，阻止目录外符号链接', async (t) => {
  const f = await fixture(t),
    page = await fetch(f.base + '/');
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await fetch(f.base + '/', { method: 'HEAD' })).status, 200);
  const foreign = await fetch(f.base + '/api/health', { headers: { Origin: 'https://example.com' } });
  assert.equal(foreign.status, 403);
  const { symlink } = await import('node:fs/promises');
  const outside = path.join(f.root, 'outside.txt');
  await writeFile(outside, 'do not expose');
  await symlink(outside, path.join(f.root, 'dist/leak.txt'));
  assert.equal((await fetch(f.base + '/leak.txt')).status, 403);
  const invalid = await fetch(f.base + '/%E0%A4%A');
  assert.equal(invalid.status, 400);
  assert.ok((await invalid.json()).error);
});

test('环境设置默认模型驱动创建预选与元数据，任务已选模型不受影响', async (t) => {
  const f = await fixture(t);
  assert.equal(
    (await f.api('/api/settings', 'PUT', { modelDefaults: { review: 'no-slash' } })).status,
    400,
    '非法默认模型被拒绝',
  );
  await f.api('/api/settings', 'PUT', { modelDefaults: { review: 'prov/review-1', development: 'prov/dev-1' } });
  const meta = await f.api('/api/meta');
  assert.equal(meta.data.models.defaults.review, 'prov/review-1');
  assert.deepEqual(
    meta.data.models.choices.map((choice) => choice.id),
    ['prov/review-1', 'prov/dev-1'],
  );
  const created = await f.api('/api/tasks', 'POST', { mode: 'review', name: '默认模型', goal: '检查' });
  assert.equal(created.data.model, 'prov/review-1');
  const explicit = await f.api('/api/tasks', 'POST', {
    mode: 'review',
    name: '显式模型',
    goal: '检查',
    model: 'prov/other-9',
  });
  assert.equal(explicit.data.model, 'prov/other-9', '显式选择覆盖默认值');
  assert.equal(
    (await f.api('/api/settings', 'PUT', { modelChoices: [{ id: 'bad', label: '非法' }] })).status,
    400,
    '非法模型预设被拒绝',
  );
  assert.equal(
    (await f.api('/api/settings', 'PUT', { modelChoices: [{ id: 'prov/p-1', label: 'A' }, { id: 'prov/p-1', label: 'B' }] }))
      .status,
    400,
    '重复模型预设被拒绝',
  );
  await f.api('/api/settings', 'PUT', { modelChoices: [{ id: 'prov/preset-1', label: '高速版' }] });
  const metaWithPreset = await f.api('/api/meta');
  assert.deepEqual(
    metaWithPreset.data.models.choices.map((choice) => choice.id),
    ['prov/review-1', 'prov/dev-1', 'prov/preset-1'],
    '预设追加在默认之后供创建任务选择',
  );
  await f.restart();
  assert.equal((await f.api('/api/meta')).data.models.defaults.development, 'prov/dev-1', '设置持久化');
});
test('创建任务默认按模式选模型，支持显式切换，环境设置不再管理模型', async (t) => {
  const f = await fixture(t);
  const review = await f.api('/api/tasks', 'POST', { mode: 'review', name: 'review', goal: 'test' });
  assert.equal(review.data.model, taskModelDefaults.review);
  const development = await f.api('/api/tasks', 'POST', {
    mode: 'development',
    name: 'dev',
    goal: 'test',
    feature: 'demo',
    scenarios: ['S1'],
    target: 'demo',
  });
  assert.equal(development.data.model, taskModelDefaults.development);
  const custom = await f.api('/api/tasks', 'POST', {
    mode: 'review',
    name: 'custom',
    goal: 'test',
    model: 'provider/custom',
  });
  assert.equal(custom.data.model, 'provider/custom');
  assert.equal(
    (await f.api('/api/tasks', 'POST', { mode: 'review', name: 'invalid', goal: 'test', model: '' })).status,
    400,
  );
  assert.equal((await f.api('/api/settings', 'PUT', { model: 'provider/model' })).status, 400);
});


test('启动时读取 OpenCode 模型，网页可刷新且保留默认配置', async (t) => {
  let calls = 0;
  const f = await fixture(t, {
    resolveExecutable: async () => '/test/opencode',
    listModels: async () => ++calls === 1 ? ['local/first', 'local/shared'] : ['local/second', 'local/shared'],
  });
  assert.equal(calls, 1);
  const before = (await f.api('/api/meta')).data.models;
  assert.ok(before.choices.some((choice) => choice.id === 'local/first'));
  assert.equal(before.catalog.status, 'ready');
  const refreshed = await f.api('/api/models/refresh', 'POST', {});
  assert.equal(refreshed.status, 200);
  assert.equal(calls, 2);
  assert.ok(refreshed.data.choices.some((choice) => choice.id === 'local/second'));
  assert.ok(!refreshed.data.choices.some((choice) => choice.id === 'local/first'));
  assert.deepEqual(refreshed.data.defaults, before.defaults);
  assert.deepEqual((await f.api('/api/meta')).data.models, refreshed.data);
});

test('文档审查可关联同特性运行验证，关系重启后保留，非法配置不产生半个任务', async (t) => {
  const f = await fixture(t);
  const input = { name: '关联审查', goal: '检查文档质量', mode: 'review', feature: 'demo',
    validation: { goal: '验证点击效果', scenarios: ['S1'], target: 'demo' } };
  const created = await f.api('/api/tasks', 'POST', input);
  assert.equal(created.status, 201);
  const review = created.data;
  const validation = (await f.api('/api/tasks/' + review.validationTaskId)).data;
  assert.equal(validation.reviewTaskId, review.id);
  assert.equal(validation.feature, 'demo');
  assert.equal(validation.mode, 'development');
  assert.equal(validation.model, review.model);
  const invalid = await f.api('/api/tasks', 'POST', { ...input, validation: { ...input.validation, scenarios: [] } });
  assert.equal(invalid.status, 400);
  assert.equal((await f.api('/api/tasks')).data.tasks.length, 2);
  await f.restart();
  assert.equal((await f.api('/api/tasks/' + review.id)).data.validationTaskId, validation.id);
  assert.equal((await f.api('/api/tasks/' + validation.id)).data.reviewTaskId, review.id);
});

test('签名准备接口持久化工程占用并支持显式放弃，冲突返回占用任务', async t => {
  const f = await fixture(t), project = path.join(f.root,'business');
  await mkdir(project);
  await writeFile(path.join(project,'build-profile.json5'), '{app:{products:[{name:"default"}],signingConfigs:[]}}');
  const create = name => f.api('/api/tasks','POST', {name,mode:'development',feature:'demo',scenarios:['S1'],target:'existing',project});
  const first = (await create('准备签名')).data, second = (await create('另一任务')).data;
  const root = id => '/api/tasks/' + id + '/verification-preparation';
  assert.equal((await f.api(root(first.id) + '/signing-workspace','POST',{})).status, 200);
  const conflict = await f.api(root(second.id) + '/signing-workspace','POST',{});
  assert.equal(conflict.status,409);
  assert.ok(conflict.data.error.includes(first.id));
  await f.restart();
  assert.equal((await f.api(root(first.id))).data.signingPreparation.project, await realpath(project));
  assert.equal((await f.api(root(first.id) + '/signing-workspace','DELETE')).status,200);
  assert.equal((await f.api(root(first.id))).data.signingPreparation,null);
  assert.equal((await f.api(root(second.id) + '/signing-workspace','POST',{})).status,200);
});
