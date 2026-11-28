import test from 'node:test';
import assert from 'node:assert/strict';
import { createModelCatalog } from '../lib/model-catalog.mjs';
import { platformMeta } from '../lib/meta.mjs';
import { modelDatalist, modelCatalogStatus, selectedModel } from '../dist/task-model-choice.js';

test('自动读取模型并与默认值和预设去重，不受预设数量限制', async () => {
  const ids = Array.from({ length: 12 }, (_, i) => `provider/model-${i}`);
  const calls = [];
  const catalog = createModelCatalog({
    resolveExecutable: async () => '/test/opencode',
    listModels: async (executable, options) => { calls.push({ executable, options }); return [...ids, ids[0], 'invalid', 'secret\nvalue']; },
  });
  await catalog.refresh({ force: false });
  assert.deepEqual(calls, [{ executable: '/test/opencode', options: { refresh: false } }]);
  assert.equal(catalog.read().ids.length, 12);
  const settings = { modelDefaults: { review: ids[0], development: ids[0] }, modelChoices: [{ id: ids[1], label: '常用' }] };
  const models = platformMeta(settings, catalog.read()).models;
  assert.equal(models.choices.length, 12);
  assert.deepEqual(models.choices.slice(0, 2), [{ id: ids[0], label: '审查默认' }, { id: ids[1], label: '常用' }]);
  assert.deepEqual(models.defaults, settings.modelDefaults);
  const snapshot = catalog.read(); snapshot.ids.push('changed/model');
  assert.equal(catalog.read().ids.length, 12);
});

test('读取失败保留最近清单且不暴露 CLI 输出，可重新读取恢复', async () => {
  let fail = false, empty = false;
  const catalog = createModelCatalog({ resolveExecutable: async () => '/test/opencode', listModels: async () => {
    if (fail) throw new Error('secret api key');
    return empty ? [] : ['provider/model'];
  } });
  await catalog.refresh();
  const checkedAt = catalog.read().checkedAt;
  fail = true;
  const failed = await catalog.refresh();
  assert.equal(failed.status, 'unavailable');
  assert.deepEqual(failed.ids, ['provider/model']);
  assert.equal(failed.checkedAt, checkedAt);
  assert.ok(!JSON.stringify(failed).includes('secret'));
  fail = false; empty = true;
  assert.equal((await catalog.refresh()).status, 'empty');
  const missing = createModelCatalog({ resolveExecutable: async () => { throw new Error('not installed'); } });
  assert.equal((await missing.refresh()).status, 'unavailable');
  assert.ok(platformMeta({}, missing.read()).models.choices.length);
});

test('多个页面同时刷新仅执行一次模型读取', async () => {
  let release, calls = 0;
  const waiting = new Promise((resolve) => { release = resolve; });
  const catalog = createModelCatalog({ resolveExecutable: async () => '/test/opencode', listModels: async () => {
    calls++; await waiting; return ['provider/model'];
  } });
  const first = catalog.refresh(), second = catalog.refresh();
  release();
  assert.deepEqual(await first, await second);
  assert.equal(calls, 1);
});

test('网页模型选项转义，读取状态清晰，保留自定义任务模型', () => {
  assert.equal(modelDatalist([{ id: 'p/"<model>', label: '<label>' }]), '<option value="p/&quot;&lt;model&gt;">&lt;label&gt;</option>');
  assert.match(modelCatalogStatus({ status: 'ready', ids: ['p/m'] }), /1 个模型/);
  assert.match(modelCatalogStatus({ status: 'empty' }), /未返回模型/);
  assert.match(modelCatalogStatus({ error: '读取失败' }), /读取失败/);
  assert.equal(selectedModel({ elements: { model: { value: 'p/discovered' } } }), 'p/discovered');
  assert.equal(selectedModel({ elements: { model: { value: 'custom' }, customModel: { value: ' p/custom ' } } }), 'p/custom');
});
