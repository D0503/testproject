import { test } from 'node:test';
import assert from 'node:assert/strict';
import { patchNode, patchChildren, patchHTML } from '../dist/dom-patch.js';
import { createLogPanel, nearBottom } from '../dist/log-panel.js';
// A small DOM adapter exercises identity, attributes, and keyed insertion without adding runtime dependencies.
class Element {
  constructor(tag, attrs = {}, children = []) {
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.attrs = { ...attrs };
    this.childNodes = [];
    this.value = '';
    this.checked = false;
    this.scrollTop = 0;
    this.type = attrs.type || '';
    this.dataset = {};
    this.options = [];
    for (const child of children) this.insertBefore(child, null);
  }
  get id() {
    return this.attrs.id || '';
  }
  get attributes() {
    return Object.entries(this.attrs).map(([name, value]) => ({ name, value }));
  }
  getAttribute(name) {
    return this.attrs[name] ?? null;
  }
  hasAttribute(name) {
    return Object.hasOwn(this.attrs, name);
  }
  setAttribute(name, value) {
    this.attrs[name] = value;
  }
  removeAttribute(name) {
    delete this.attrs[name];
  }
  cloneNode(deep) {
    const node = new Element(this.tagName, this.attrs, deep ? this.childNodes.map((n) => n.cloneNode(true)) : []);
    node.checked = this.checked;
    return node;
  }
  insertBefore(node, before) {
    if (node.parentNode) node.remove();
    const index = before ? this.childNodes.indexOf(before) : this.childNodes.length;
    this.childNodes.splice(index, 0, node);
    node.parentNode = this;
  }
  remove() {
    const parent = this.parentNode;
    if (parent) {
      parent.childNodes.splice(parent.childNodes.indexOf(this), 1);
      this.parentNode = null;
    }
  }
  replaceWith(next) {
    const parent = this.parentNode;
    parent.insertBefore(next, this);
    this.remove();
  }
}
class Text {
  constructor(value) {
    this.nodeType = 3;
    this.nodeValue = value;
  }
  cloneNode() {
    return new Text(this.nodeValue);
  }
  remove() {
    Element.prototype.remove.call(this);
  }
  replaceWith(next) {
    Element.prototype.replaceWith.call(this, next);
  }
}
test('局部更新保留回答框、已展开目录与日志滚动容器，只更新变化的状态', () => {
  const reply = new Element('textarea', { id: 'reply' }, [new Text('')]);
  reply.value = '未提交的回答';
  const details = new Element('details', { id: 'path', open: '' }, [new Text('old')]);
  const log = new Element('div', { id: 'log', 'data-preserve-content': '' }, [new Text('历史日志')]);
  log.scrollTop = 120;
  const status = new Element('span', { id: 'status' }, [new Text('运行中')]);
  const root = new Element('div', {}, [reply, details, log, status]);
  const fresh = new Element('div', {}, [
    new Element('textarea', { id: 'reply' }),
    new Element('details', { id: 'path' }, [new Text('new')]),
    new Element('div', { id: 'log', 'data-preserve-content': '' }, [new Text('placeholder')]),
    new Element('span', { id: 'status' }, [new Text('暂停')]),
  ]);
  patchChildren(root, fresh);
  assert.equal(root.childNodes[0], reply);
  assert.equal(reply.value, '未提交的回答');
  assert.equal(details.hasAttribute('open'), true);
  assert.equal(log.scrollTop, 120);
  assert.equal(log.childNodes[0].nodeValue, '历史日志');
  assert.equal(status.childNodes[0].nodeValue, '暂停');
});
test('列表插入、重排和删除保留已有行身份与勾选状态，操作中按钮不被提前启用', () => {
  const row = (id) => new Element('tr', { 'data-key': id }, [new Element('td', {}, [new Text(id)])]);
  const a = row('a'),
    b = row('b'),
    root = new Element('tbody', {}, [a, b]);
  patchChildren(root, new Element('tbody', {}, [row('c'), row('b'), row('a')]));
  assert.equal(root.childNodes[1], b);
  assert.equal(root.childNodes[2], a);
  patchChildren(root, new Element('tbody', {}, [row('a')]));
  assert.equal(root.childNodes[0], a);
  assert.equal(root.childNodes.length, 1);
  const button = new Element('button', { disabled: '' });
  button.dataset.busy = 'true';
  patchNode(button, new Element('button'));
  assert.equal(button.hasAttribute('disabled'), true);
  const checkbox = new Element('input', { type: 'checkbox' }),
    next = new Element('input', { type: 'checkbox' });
  next.checked = true;
  patchNode(checkbox, next);
  assert.equal(checkbox.checked, true);
});
function logsFixture(request) {
  const element = { textContent: '', scrollTop: 0, scrollHeight: 1000, clientHeight: 100 },
    status = { textContent: '' },
    button = { textContent: '', setAttribute() {} },
    more = { hidden: false };
  let page = 'A';
  const panel = createLogPanel({
    request,
    isCurrent: (id) => id === page,
    output: () => element,
    moreButton: () => more,
    statusElement: () => status,
    followButton: () => button,
  });
  return {
    panel,
    element,
    status,
    button,
    more,
    set page(value) {
      page = value;
    },
  };
}
const entry = (message, stageId = 'prepare') => ({ message, stageId, time: '2026-10-14T00:00:00Z' });
test('向上滚动停止跟随，追加日志保持位置，手动恢复跟随并按阶段筛选', async () => {
  let round = 0;
  const f = logsFixture(async () => ({
    logs: [entry(++round === 1 ? 'first' : 'second', 'quality')],
    cursor: round,
    hasMore: false,
  }));
  let appended = 0;
  f.element.ownerDocument = { createTextNode: (value) => ({ textContent: value }) };
  f.element.append = (node) => {
    appended++;
    f.element.textContent += node.textContent;
  };
  f.panel.attach('A');
  await f.panel.read('A');
  assert.equal(f.element.scrollTop, 1000);
  f.element.scrollTop = 100;
  f.element.onscroll();
  await f.panel.read('A');
  assert.equal(f.element.scrollTop, 100);
  assert.match(f.element.textContent, /first/);
  assert.match(f.element.textContent, /second/);
  assert.equal(appended, 1);
  f.panel.setFilter('prepare');
  assert.equal(f.element.textContent, '暂无日志');
  f.panel.setFilter('quality');
  f.panel.toggleFollow();
  assert.equal(f.element.scrollTop, 1000);
  assert.equal(nearBottom({ scrollHeight: 1000, clientHeight: 100, scrollTop: 880 }), true);
});
test('切换任务后的旧日志响应不覆盖新任务，每个任务同时只发一次请求', async () => {
  let resolveA,
    count = 0;
  const f = logsFixture((url) => {
    count++;
    return url.includes('/A/')
      ? new Promise((r) => (resolveA = r))
      : Promise.resolve({ logs: [entry('B logs')], cursor: 1, hasMore: false });
  });
  f.panel.attach('A');
  const first = f.panel.read('A');
  assert.equal(first, f.panel.read('A'));
  f.page = 'B';
  f.panel.attach('B');
  await f.panel.read('B');
  resolveA({ logs: [entry('A logs')], cursor: 1, hasMore: false });
  await first;
  assert.equal(count, 2);
  assert.match(f.element.textContent, /B logs/);
  assert.ok(!f.element.textContent.includes('A logs'));
});
test('日志读取失败保留已有内容并支持重试', async () => {
  let round = 0;
  const f = logsFixture(async () => {
    if (++round === 2) throw new Error('网络失败');
    return { logs: [entry('record ' + round)], cursor: round, hasMore: false };
  });
  f.panel.attach('A');
  await f.panel.read('A');
  await f.panel.read('A');
  assert.match(f.element.textContent, /record 1/);
  assert.match(f.status.textContent, /网络失败/);
  await f.panel.read('A');
  assert.match(f.element.textContent, /record 3/);
});

test('节点重排后恢复焦点与光标，避免滚动跳转', () => {
  const prior = globalThis.document,
    a = new Element('input', { id: 'a' }),
    b = new Element('input', { id: 'b' }),
    root = new Element('div', {}, [a, b]);
  b.selectionStart = 2;
  b.selectionEnd = 4;
  b.selectionDirection = 'forward';
  let focusedOptions, selection;
  const next = new Element('div', {}, [new Element('input', { id: 'b' }), new Element('input', { id: 'a' })]);
  const doc = { activeElement: b, createElement: () => ({ content: next, set innerHTML(value) {} }) };
  root.contains = (node) => root.childNodes.includes(node);
  const insert = root.insertBefore.bind(root);
  root.insertBefore = (node, before) => {
    if (node === b) doc.activeElement = null;
    insert(node, before);
  };
  b.focus = (options) => {
    focusedOptions = options;
    doc.activeElement = b;
  };
  b.setSelectionRange = (...args) => (selection = args);
  globalThis.document = doc;
  try {
    patchHTML(root, 'new markup');
    assert.equal(doc.activeElement, b);
    assert.deepEqual(focusedOptions, { preventScroll: true });
    assert.deepEqual(selection, [2, 4, 'forward']);
  } finally {
    globalThis.document = prior;
  }
});
