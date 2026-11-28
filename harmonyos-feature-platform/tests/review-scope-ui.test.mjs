import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { platformMeta } from '../lib/meta.mjs';

test('新建审查不显示文档范围或清单，自动审查全部相关文档', async t => {
  const dom = new JSDOM(await readFile(new URL('../dist/index.html', import.meta.url), 'utf8'), { url: 'http://localhost/#review' });
  const keys = ['window', 'document', 'location', 'FormData', 'Event', 'File', 'HTMLDialogElement', 'fetch', 'setInterval', 'setTimeout'];
  const previous = Object.fromEntries(keys.map(key => [key, globalThis[key]]));
  Object.assign(globalThis, Object.fromEntries(keys.filter(key => key in dom.window).map(key => [key, dom.window[key]])));
  globalThis.setInterval = () => 0;
  globalThis.setTimeout = (...args) => { const timer = previous.setTimeout(...args); timer.unref(); return timer; };
  t.after(() => { Object.assign(globalThis, previous); dom.window.close(); });
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  const features = [{ id: 'feature', name: '闪控窗', status: 'ready', scenarios: [], reviewDocuments: [
    { id: 'guide', title: '开发指南', roleLabel: '开发指南' }, { id: 'practice', title: '实践文档', roleLabel: '实践文档' },
  ] }];
  let submitted;
  let uploaded;
  globalThis.fetch = async (url, options) => {
    if (url === '/api/uploads') {
      uploaded = options;
      return {ok:true,json:async()=>({id:'supplement-upload',name:'extra.md'})};
    }
    if (url === '/api/tasks' && options.method === 'POST') {
      submitted = JSON.parse(options.body);
      return { ok: false, json: async () => ({ error: '测试停止于请求边界' }) };
    }
    const result = url === '/api/capabilities' ? { features } : url === '/api/meta' ? platformMeta() : url === '/api/settings' ? platformMeta().settingsDefaults : { tasks: [] };
    return { ok: true, json: async () => result };
  };
  await import('../dist/app.js');
  document.querySelector('[data-action="create-review"]').click();
  const form = document.querySelector('#createForm');
  form.elements.feature.value = 'feature';
  form.elements.feature.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.equal(document.querySelector('#reviewScopeField'), null);
  assert.equal(form.elements.reviewScope, undefined);
  assert.equal(document.querySelector('#reviewDocumentsField'), null);
  assert.equal(document.querySelector('#reviewDocumentsBox'), null);
  assert.equal(document.querySelector('#sourceField').hidden, false);
  assert.equal(form.elements.sourceType.value,'none');
  form.elements.name.value = '审查'; form.elements.goal.value = '核对接口和模板';
  form.dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
  for (let i = 0; i < 50 && !submitted; i++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(submitted);
  assert.equal(submitted.reviewScope, 'feature');
  assert.equal(submitted.reviewDocuments, undefined);
  assert.equal(submitted.sourceType, 'none');
  const submit = async () => {
    submitted = null;
    for(let i=0;i<50 && form.querySelector('[type="submit"]').disabled;i++) await new Promise(resolve=>setImmediate(resolve));
    form.dispatchEvent(new dom.window.Event('submit',{cancelable:true}));
    for(let i=0;i<50 && !submitted;i++) await new Promise(resolve=>setImmediate(resolve));
    assert.ok(submitted);
  };
  form.elements.sourceType.value='url';
  form.elements.sourceType.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
  assert.equal(document.querySelector('#reviewSourceInput').hidden,false);
  form.elements.source.value='https://developer.huawei.com/consumer/cn/doc/guide';
  await submit();
  assert.equal(submitted.sourceType,'url');
  assert.equal(submitted.source,form.elements.source.value);
  assert.equal(submitted.reviewScope,'feature');
  form.elements.sourceType.value='path';
  form.elements.source.value='/tmp/supplement.md';
  await submit();assert.equal(submitted.source,'/tmp/supplement.md');
  form.elements.sourceType.value='upload';
  form.elements.sourceType.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
  assert.equal(document.querySelector('#reviewSourceFile').hidden,false);
  const file=new dom.window.File(['# 补充资料'],'extra.md',{type:'text/markdown'});
  Object.defineProperty(document.querySelector('#reviewSourceFile'),'files',{value:[file],configurable:true});
  await submit();
  assert.equal(uploaded.body,file);
  assert.equal(uploaded.headers['X-File-Name'],'extra.md');
  assert.equal(submitted.uploadId,'supplement-upload');
  assert.equal(submitted.sourceType,'upload');
  assert.equal(submitted.source,undefined);
  const oversized = new dom.window.File([new Uint8Array(1024 * 1024 + 1)],'large.txt');
  Object.defineProperty(document.querySelector('#reviewSourceFile'),'files',{value:[oversized],configurable:true});
  uploaded = null; submitted = null;
  for(let i=0;i<50 && form.querySelector('[type="submit"]').disabled;i++) await new Promise(resolve=>setImmediate(resolve));
  await form.onsubmit({preventDefault(){}});
  assert.equal(uploaded,null);
  assert.equal(submitted,null);
  assert.match(form.textContent,/1 MiB/);
});
