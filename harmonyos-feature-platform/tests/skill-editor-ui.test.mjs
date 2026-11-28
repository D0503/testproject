import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import MarkdownIt from 'markdown-it';
import createDOMPurify from 'dompurify';
import { openSkillEditor } from '../dist/skill-editor.js';

async function settleUntil(check) {
  for (let i = 0; i < 50; i++) {
    if (check()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(check(), '页面操作未完成');
}

test('文件名右侧恢复按钮一次确认即可恢复初始内容，并清除校验状态', async (t) => {
  const dom = new JSDOM('');
  const previous = Object.fromEntries(['window', 'document', 'fetch'].map((key) => [key, globalThis[key]]));
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  window.markdownit = MarkdownIt;
  window.DOMPurify = createDOMPurify(window);
  t.after(() => { Object.assign(globalThis, previous); dom.window.close(); });
  dom.window.HTMLElement.prototype.scrollIntoView = function () {};
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function (value = '') {
    this.returnValue = value; this.open = false; this.dispatchEvent(new dom.window.Event('close'));
  };
  let content = 'saved change', revision = 'saved', restores = 0;
  const state = () => ({ draft: true, revision, baseHash: 'base', currentHash: 'base', files: [{ path: 'SKILL.md', editable: true }] });
  globalThis.fetch = async (url, options) => {
    let result;
    if (url.endsWith('/restore')) {
      assert.deepEqual(JSON.parse(options.body), { revision: 'saved', path: 'SKILL.md' });
      content = 'initial content'; revision = 'restored'; restores++; result = state();
    } else if (url.includes('/file?')) result = { editable: true, content };
    else if (url.endsWith('/review')) result = { ok: true, errors: [], warnings: [], changes: [{ path: 'SKILL.md', kind: '修改', before: 'initial content', after: content }] };
    else result = state();
    return { ok: true, json: async () => result };
  };
  await openSkillEditor({ onApplied() {} });
  const dialog = document.querySelector('.skill-dialog');
  const button = dialog.querySelector('.skill-file-heading [data-skill="restore"]');
  assert.ok(button);
  assert.equal(dialog.querySelector('.skill-toolbar [data-skill="restore"]'), null);
  dialog.querySelector('[data-skill="review"]').click();
  await settleUntil(() => !dialog.querySelector('[data-skill="apply"]').disabled);
  const textarea = dialog.querySelector('textarea');
  textarea.value = 'unsaved change';
  textarea.dispatchEvent(new dom.window.Event('input'));
  button.click();
  await settleUntil(() => document.querySelector('.skill-prompt'));
  document.querySelector('.skill-prompt form').dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
  await settleUntil(() => textarea.value === 'initial content' && !button.disabled);
  assert.equal(restores, 1);
  assert.equal(document.querySelector('.skill-prompt'), null);
  assert.equal(dialog.querySelector('.skill-review').textContent, '');
  assert.equal(dialog.querySelector('[data-skill="apply"]').disabled, true);
  assert.equal(dialog.querySelector('.skill-file-name').textContent, 'SKILL.md · 编辑草稿');
});

test('自动创建草稿，撤销仅影响当前输入，丢弃后仍可继续编辑', async (t) => {
  const dom = new JSDOM('');
  const previous = Object.fromEntries(['window', 'document', 'fetch'].map((key) => [key, globalThis[key]]));
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  window.markdownit = MarkdownIt;
  window.DOMPurify = createDOMPurify(window);
  t.after(() => { Object.assign(globalThis, previous); dom.window.close(); });
  dom.window.HTMLElement.prototype.scrollIntoView = function () {};
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function (value = '') {
    this.returnValue = value; this.open = false; this.dispatchEvent(new dom.window.Event('close'));
  };
  let draft = false, revision, content = 'initial', creates = 0;
  const requests = [];
  const state = () => ({ draft, revision, baseHash: 'base', currentHash: 'base', files: [{ path: 'SKILL.md', editable: true }] });
  globalThis.fetch = async (url, options) => {
    requests.push(url);
    if (url.endsWith('/create')) { draft = true; revision = `draft-${++creates}`; }
    if (url.endsWith('/write')) {
      assert.equal(JSON.parse(options.body).revision, revision);
      content = JSON.parse(options.body).content; revision += '-saved';
    }
    if (url.endsWith('/discard')) { draft = false; revision = undefined; content = 'initial'; }
    return { ok: true, json: async () => url.includes('/file?') ? { editable: true, content } : state() };
  };
  await openSkillEditor({ onApplied() {} });
  const dialog = document.querySelector('.skill-dialog'), textarea = dialog.querySelector('textarea');
  assert.equal(creates, 1);
  assert.equal(textarea.readOnly, false);
  assert.deepEqual([...dialog.querySelectorAll('.skill-toolbar button')].map((b) => b.textContent), ['保存草稿', '差异与校验', '应用修改', '丢弃草稿']);
  assert.equal(dialog.querySelector('[data-skill="create"]'), null);
  const undo = dialog.querySelector('.skill-file-heading [data-skill="undo"]');
  assert.equal(undo.textContent, '撤销本次输入');
  assert.equal(dialog.querySelector('[data-skill="restore"]').textContent, '恢复编辑前内容');
  assert.equal(undo.disabled, true);
  const edit = (text) => { textarea.value = text; textarea.dispatchEvent(new dom.window.Event('input')); };
  edit('saved change');
  dialog.querySelector('[data-skill="save"]').click();
  await settleUntil(() => content === 'saved change' && !dialog.querySelector('[data-skill="save"]').disabled);
  edit('unsaved change');
  const requestCount = requests.length;
  undo.click();
  await settleUntil(() => textarea.value === 'saved change' && undo.disabled);
  assert.equal(requests.length, requestCount);
  dialog.querySelector('[data-skill="discard"]').click();
  await settleUntil(() => document.querySelector('.skill-prompt'));
  document.querySelector('.skill-prompt form').dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
  await settleUntil(() => creates === 2 && textarea.value === 'initial' && !textarea.readOnly);
  edit('next edit');
  dialog.querySelector('[data-skill="save"]').click();
  await settleUntil(() => content === 'next edit');
});
