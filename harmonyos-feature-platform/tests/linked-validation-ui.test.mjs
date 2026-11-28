import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { platformMeta } from '../lib/meta.mjs';

async function settleUntil(check) {
  for (let i = 0; i < 50; i++) {
    if (check()) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.ok(check(), '表单操作未完成');
}

test('新建审查中按特性启用运行验证，显示所需输入并提交关联配置', async (t) => {
  const dom = new JSDOM(await readFile(new URL('../dist/index.html', import.meta.url), 'utf8'), { url: 'http://localhost/#review' });
  const keys = ['HTMLDialogElement', 'window', 'document', 'location', 'FormData', 'Event', 'File', 'fetch', 'setInterval'];
  const previous = Object.fromEntries(keys.map(key => [key, globalThis[key]]));
  Object.assign(globalThis, Object.fromEntries(keys.filter(key => key in dom.window).map(key => [key, dom.window[key]])));
  globalThis.setInterval = () => 0;
  // App toast timers should not hold this test process open.
  const oldTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (...args) => { const timer = oldTimeout(...args); timer.unref(); return timer; };
  t.after(() => { Object.assign(globalThis, previous); globalThis.setTimeout = oldTimeout; dom.window.close(); });
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  const features = [
    { id: 'demo', name: '测试特性', status: 'ready', reviewDocuments: [{ id: 'guide', title: '开发指南' }], scenarios: [{ id: 'S1', name: '点击' }] },
    { id: 'planned', name: '未就绪', status: 'planned', scenarios: [] },
  ];
  let submitted;
  globalThis.fetch = async (url, options) => {
    if (url === '/api/tasks' && options.method === 'POST') {
      submitted = JSON.parse(options.body);
      return { ok: false, json: async () => ({ error: '测试在请求边界停止' }) };
    }
    const data = url === '/api/capabilities' ? { features }
      : url === '/api/meta' ? platformMeta()
      : url === '/api/settings' ? platformMeta().settingsDefaults : { tasks: [] };
    return { ok: true, json: async () => data };
  };
  await import('../dist/app.js');
  document.querySelector('[data-action="create-review"]').click();
  const form = document.querySelector('#createForm'), checkbox = document.querySelector('#withValidation');
  assert.equal(checkbox.disabled, false);
  form.elements.feature.value = 'demo';
  form.elements.feature.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.equal(checkbox.disabled, false);
  checkbox.click();
  assert.equal(document.querySelector('#sceneField').hidden, false);
  assert.equal(document.querySelector('#validationGoalField').hidden, false);
  assert.equal(document.querySelector('#sourceField').hidden, false);
  form.elements.sourceType.value = 'path';
  form.elements.sourceType.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.equal(document.querySelector('#reviewSourceInput').hidden, false);
  form.elements.source.value = '/tmp/review-supplement.md';
  form.elements.name.value = '文档审查'; form.elements.goal.value = '检查质量';
  form.elements.validationGoal.value = '验证点击效果';
  form.elements.scenarios.checked = true;
  form.dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
  await settleUntil(() => submitted);
  assert.equal(submitted.mode, 'review');
  assert.equal(submitted.feature, 'demo');
  assert.equal(submitted.reviewScope, 'feature');
  assert.equal(submitted.sourceType, 'path');
  assert.equal(submitted.source, '/tmp/review-supplement.md');
  assert.deepEqual(submitted.validation.scenarios, ['S1']);
  assert.equal(submitted.validation.goal, '验证点击效果');
  assert.equal(submitted.validation.target, 'demo');
  form.elements.feature.value = 'planned';
  form.elements.feature.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.equal(checkbox.checked, false);
  assert.equal(checkbox.disabled, true);
  assert.equal(document.querySelector('#sceneField').hidden, true);

  document.querySelector('#createDialog').close();
  location.hash = '#development';
  window.dispatchEvent(new dom.window.Event('hashchange'));
  await settleUntil(() => document.querySelector('[data-feature="demo"]'));
  document.querySelector('[data-feature="demo"]').click();
  const development = document.querySelector('#createForm');
  assert.equal(document.querySelector('#sourceField').hidden, true);
  const source = document.querySelector('#scenarioSource');
  assert.equal(document.querySelector('#customScenarioField').hidden, true);
  source.value = 'custom';
  source.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.equal(document.querySelector('#sceneField').hidden, true);
  assert.equal(document.querySelector('#customScenarioField').hidden, false);
  assert.equal(development.elements.target.value, 'demo');
  assert.equal(development.elements.target.disabled, true);
  development.elements.name.value = '自定义验证';
  assert.equal(development.elements.goal.required, false);
  development.elements.goal.value = ''; 
  submitted = undefined;
  development.dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
  assert.match(document.querySelector('#formError').textContent, /请描述/);
  assert.equal(submitted, undefined);
  development.elements.customScenario.value = '点击启动倒计时，停止后关闭窗口';
  development.dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
  await settleUntil(() => submitted);
  assert.equal(submitted.goal, '');
  assert.equal(submitted.scenarioSource, 'custom');
  assert.equal(submitted.customScenario, '点击启动倒计时，停止后关闭窗口');
  assert.equal(submitted.target, 'demo');
  assert.deepEqual(submitted.scenarios, []);
  source.value = 'registered';
  source.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.equal(document.querySelector('#sceneField').hidden, false);
  assert.equal(document.querySelector('#customScenarioField').hidden, true);
  assert.equal(development.elements.target.disabled, false);
});
