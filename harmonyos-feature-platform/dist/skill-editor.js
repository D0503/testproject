import { enhanceMarkdown } from './markdown-renderer.js';
import { api } from './api.js';
import { esc, icon } from './ui.js';
import { markdown } from './reports.js';
const base = '/api/capabilities/skill';

export async function openSkillEditor({ onApplied }) {
  let state = await api(base), selected = '', saved = '', file = null, reviewed = null, busy = false;
  if (!state.draft) state = await api(base + '/create', { method: 'POST', body: {} });
  const dialog = document.createElement('dialog');
  dialog.className = 'skill-dialog';
  dialog.innerHTML = `<div class="dialog-head"><div><h2>Skill 管理</h2><small>编辑 engine · 保存到草稿，应用后新任务生效</small></div><button type="button" class="close" data-skill="close" aria-label="关闭">${icon('close')}</button></div>
    <div class="skill-toolbar"><button class="btn" data-skill="save">保存草稿</button><button class="btn" data-skill="review">差异与校验</button><button class="btn primary" data-skill="apply">应用修改</button><button class="btn skill-discard" data-skill="discard">丢弃草稿</button></div>
    <div class="skill-status" role="status"></div><div class="skill-layout"><aside class="skill-sidebar" id="skill-file-sidebar"><label>搜索文件<input class="skill-search" placeholder="输入文件名" aria-label="搜索文件"></label><div class="skill-file-actions"><button class="btn small" data-skill="new">新建</button><button class="btn small" data-skill="move">重命名</button><button class="btn small" data-skill="remove">删除</button></div><p class="skill-file-hint" role="status"></p><div class="skill-tree"></div></aside>
    <div class="skill-sidebar-rail"><button type="button" class="skill-sidebar-toggle" data-sidebar-toggle aria-controls="skill-file-sidebar" aria-expanded="true" aria-label="收起文件目录" title="收起文件目录"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/><path class="skill-toggle-chevron" d="m15 9-3 3 3 3"/></svg></button></div><section class="skill-main"><div class="skill-file-heading"><span class="skill-file-name"></span><div class="skill-current-file-actions"><button class="btn small" data-skill="undo">撤销本次输入</button><button class="btn small" data-skill="restore">恢复编辑前内容</button></div></div><textarea class="skill-code" spellcheck="false" aria-label="Skill 文件内容"></textarea><div class="skill-preview report-sheet markdown-body"></div></section></div><section class="skill-review"></section>`;
  document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s);
  const status = (text) => { $('.skill-status').textContent = text; };
  const dirty = () => file?.editable && $('.skill-code').value !== saved;
  const guard = async () => !dirty() || await ask('当前文件有未保存修改，是否放弃这些修改？');
  function buttons() {
    $('.skill-code').readOnly = busy || !state.draft;
    for (const button of dialog.querySelectorAll('[data-skill]')) {
      const action = button.dataset.skill;
      button.title = ['move','remove'].includes(action) && selected === 'SKILL.md' ? 'SKILL.md 是入口文件，不能重命名或删除' : ['move','remove'].includes(action) && !file?.editable ? '请先选择一个文本文件' : '';
      button.disabled = busy || (['save','undo','restore','review','discard'].includes(action) && !state.draft) || (['save','undo','restore','move','remove'].includes(action) && !file?.editable) || (['move','remove'].includes(action) && selected === 'SKILL.md') || (action === 'undo' && !dirty()) || (action === 'apply' && (!reviewed || reviewed !== state.revision || dirty()));
    }
    $('.skill-file-hint').textContent = selected === 'SKILL.md' ? '入口文件不可重命名或删除；可选择其他文本文件操作。' : '新建会直接创建空白 .md 文件；文件操作在应用后生效。';
  }
  function renderTree() {
    const query = $('.skill-search').value.toLowerCase();
    const root = { children: new Map() };
    for (const file of state.files.filter((f) => f.path.toLowerCase().includes(query))) {
      let node = root;
      const parts = file.path.split('/');
      for (const part of parts) { if (!node.children.has(part)) node.children.set(part, { children: new Map() }); node = node.children.get(part); }
      node.file = file;
    }
    const tree = (node) => [...node.children].sort(([a, x], [b, y]) => Number(!x.file) - Number(!y.file) || a.localeCompare(b)).map(([label, child]) => child.file
      ? `<button class="skill-file ${child.file.path === selected ? 'selected' : ''}" data-file="${esc(child.file.path)}" title="${esc(child.file.path)}">${esc(label)}</button>`
      : `<details open class="skill-folder"><summary>${esc(label)}</summary><div>${tree(child)}</div></details>`).join('');
    $('.skill-tree').innerHTML = tree(root);
    buttons();
  }
  function preview() {
    const content = $('.skill-code').value;
    if (!file?.editable) { $('.skill-preview').innerHTML = file?.image ? `<img class="skill-image" alt="${esc(selected)}" src="${file.image}">` : '<p>此文件仅支持查看文件信息。</p>'; return; }
    if (selected.endsWith('.md')) { $('.skill-preview').innerHTML = markdown(content, { headingPrefix: 'skill' }); enhanceMarkdown($('.skill-preview')); }
    else {
      let formatted = content;
      if (selected.endsWith('.json')) { try { formatted = JSON.stringify(JSON.parse(content), null, 2); } catch { /* Preview incomplete JSON as plain source while editing. */ } }
      const highlighted = esc(formatted).replace(/(&quot;(?:[^&]|&(?!quot;))*?&quot;)|\b(true|false|null|const|let|import|export|return|async|await|function)\b|\b(\d+)\b/g, (match, string, keyword) => `<span class="${string ? 'syntax-string' : keyword ? 'syntax-keyword' : 'syntax-number'}">${match}</span>`);
      $('.skill-preview').innerHTML = `<pre><code>${highlighted}</code></pre>`;
    }
  }
  function showState(message) { status(`${state.draft ? '草稿已保存' : '当前已应用版本'} · engine ${state.currentHash.slice(0,12)}${state.draft && state.baseHash !== state.currentHash ? ' · 源码已变化，请丢弃草稿后重新编辑' : ''}${message ? ' · ' + message : ''}`); renderTree(); }
  async function load(name) {
    file = await api(base + '/file?path=' + encodeURIComponent(name)); selected = name; saved = file.content || '';
    $('.skill-code').value = saved; $('.skill-code').hidden = !file.editable;
    $('.skill-code').readOnly = !state.draft;
    $('.skill-file-name').textContent = `${name} · ${file.editable ? state.draft ? '编辑草稿' : '只读' : '资源预览'}`;
    $('.skill-code').scrollTop = 0; $('.skill-preview').scrollTop = 0;
    preview(); renderTree();
  }
  async function post(action, extra = {}) { return api(base + '/' + action, { method: 'POST', body: { revision: state.revision, ...extra } }); }
  function invalidate() { reviewed = null; $('.skill-review').innerHTML = ''; }
  async function ensureDraft() {
    if (state.draft) return;
    state = await post('create');
    invalidate();
    showState();
  }
  async function action(name) {
    if (name === 'close') { if (await guard()) dialog.close(); return; }
    if (name === 'save') { state = await post('write', { path: selected, content: $('.skill-code').value }); saved = $('.skill-code').value; invalidate(); showState(); return; }
    if (name === 'undo') { $('.skill-code').value = saved; preview(); showState('已撤销本次输入'); return; }
    if (name === 'review') {
      if (dirty()) throw new Error('请先保存当前文件，再校验完整草稿');
      const result = await post('review'); reviewed = result.ok && result.changes.length ? state.revision : null;
      $('.skill-review').innerHTML = `<h3>差异与校验 · ${result.ok ? '通过' : '未通过'}</h3>${result.errors.map((e) => `<p class="skill-error">${esc(e)}</p>`).join('')}${result.warnings.map((w) => `<p>${esc(w)}</p>`).join('')}<p>${result.changes.length} 个文件变更</p>` + result.changes.map((c) => `<details open><summary>${esc(c.kind)} ${esc(c.path)}</summary><div class="skill-diff"><div><strong>当前版本</strong><pre>${diffLines(c.before, c.after, 'removed')}</pre></div><div><strong>草稿</strong><pre>${diffLines(c.after, c.before, 'added')}</pre></div></div></details>`).join('');
      buttons(); $('.skill-review').scrollIntoView({ behavior: 'smooth', block: 'start' }); return;
    }
    if (name === 'restore') {
      if (!await ask(`将 ${selected} 恢复到创建草稿前的版本？其他文件的修改保留；本次新建的文件将移除。恢复后需要重新校验。`)) return;
      const restored = selected;
      state = await post('restore', { path: restored });
      invalidate();
      await load(state.files.some((entry) => entry.path === restored) ? restored : 'SKILL.md');
      showState(`已恢复文件：${restored}，请重新校验后应用`);
      return;
    }
    if (!await guard()) return;
    if (name === 'new') {
      await ensureDraft();
      const directory = selected.includes('/') ? selected.slice(0, selected.lastIndexOf('/') + 1) : '';
      let target = directory + '未命名.md', suffix = 2;
      while (state.files.some((entry) => entry.path === target)) target = directory + `未命名-${suffix++}.md`;
      state = await post('write', { path: target, content: '', createOnly: true });
      $('.skill-search').value = '';
      invalidate();
      await load(target);
      showState(`已创建空文件：${target}，可直接编辑或重命名`);
      $('.skill-tree .selected')?.scrollIntoView({ block: 'nearest' });
      $('.skill-code').focus();
    }
    if (name === 'move') {
      const entered = await ask('新的文件路径', selected);
      const to = entered?.trim(); if (!to || to === selected) return;
      await ensureDraft();
      const from = selected;
      state = await post('move', { path: from, to });
      $('.skill-search').value = '';
      invalidate(); await load(to); showState(`已重命名：${from} → ${to}（草稿，应用后生效）`);
      $('.skill-tree .selected')?.scrollIntoView({ block: 'nearest' });
    }
    if (name === 'remove') {
      if (!await ask(`从草稿删除 ${selected}？应用后才影响 engine。`)) return;
      await ensureDraft();
      state = await post('remove', { path: selected }); invalidate(); await load('SKILL.md'); showState('文件已从草稿删除');
    }
    if (name === 'discard') {
      if (!await ask('丢弃整个草稿的所有修改？当前 engine 保持原样。')) return;
      state = await post('discard'); invalidate(); await ensureDraft(); await load('SKILL.md'); showState('已丢弃原草稿，开始新的编辑');
    }
    if (name === 'apply') {
      if (reviewed !== state.revision) throw new Error('请先完成差异与校验');
      if (!await ask('将已校验的草稿应用到 engine？新任务使用更新内容；旧任务在快照完整时可继续恢复原版本。')) return;
      state = await post('apply'); invalidate(); await ensureDraft(); await load('SKILL.md'); showState('修改已应用'); await onApplied();
    }
  }
  dialog.addEventListener('click', async (event) => {
    const button = event.target.closest('button'); if (!button) return;
    event.stopPropagation();
    if (button.hasAttribute('data-sidebar-toggle')) {
      const collapsed = $('.skill-layout').classList.toggle('sidebar-collapsed');
      $('.skill-sidebar').hidden = collapsed;
      button.setAttribute('aria-expanded', String(!collapsed));
      button.setAttribute('aria-label', collapsed ? '展开文件目录' : '收起文件目录');
      button.title = collapsed ? '展开文件目录' : '收起文件目录';
      syncScroll($('.skill-code'), $('.skill-preview'));
      return;
    }
    if (busy) return;
    busy = true; buttons();
    try { if (button.dataset.file) { if (await guard()) await load(button.dataset.file); } else if (button.dataset.skill) await action(button.dataset.skill); }
    catch (e) { status(e.message); }
    finally { busy = false; buttons(); }
  });
  // Rendered Markdown and source have different heights. Synchronize their
  // relative reading progress and ignore the resulting programmatic event.
  const scrollTargets = new WeakMap();
  function syncScroll(source, target) {
    const expected = scrollTargets.get(source);
    scrollTargets.delete(source);
    if (expected !== undefined && Math.abs(source.scrollTop - expected) <= 1) return;
    const range = source.scrollHeight - source.clientHeight;
    const progress = range > 0 ? Math.max(0, Math.min(1, source.scrollTop / range)) : 0;
    const next = progress * Math.max(0, target.scrollHeight - target.clientHeight);
    if (Math.abs(target.scrollTop - next) <= 1) return;
    target.scrollTop = next;
    scrollTargets.set(target, target.scrollTop);
  }
  const sourcePane = $('.skill-code'), previewPane = $('.skill-preview');
  sourcePane.addEventListener('scroll', () => syncScroll(sourcePane, previewPane), { passive: true });
  previewPane.addEventListener('scroll', () => syncScroll(previewPane, sourcePane), { passive: true });
  $('.skill-search').addEventListener('input', renderTree);
  $('.skill-code').addEventListener('input', () => { preview(); scrollTargets.delete(sourcePane); syncScroll(sourcePane, previewPane); buttons(); status('当前文件有未保存修改'); });
  $('.skill-code').addEventListener('keydown', (e) => { if (e.key === 'Tab') { e.preventDefault(); const el = e.target; el.setRangeText('  ', el.selectionStart, el.selectionEnd, 'end'); el.dispatchEvent(new Event('input')); } });
  dialog.addEventListener('cancel', async (e) => { e.preventDefault(); if (!busy && await guard()) dialog.close(); });
  const beforeUnload = (event) => { if (dirty()) { event.preventDefault(); event.returnValue = ''; } };
  window.addEventListener('beforeunload', beforeUnload);
  dialog.addEventListener('close', () => { window.removeEventListener('beforeunload', beforeUnload); dialog.remove(); }, { once: true });
  dialog.showModal(); showState(); await load('SKILL.md');
}

// Highlight changed lines while keeping both complete files available for review.
function diffLines(text, other, kind) {
  const lines = text.split('\n'), compared = other.split('\n');
  let prefix = 0, suffix = 0;
  while (prefix < Math.min(lines.length, compared.length) && lines[prefix] === compared[prefix]) prefix++;
  while (suffix < Math.min(lines.length, compared.length) - prefix && lines[lines.length - 1 - suffix] === compared[compared.length - 1 - suffix]) suffix++;
  return lines.map((line, i) => `<span class="diff-line ${i >= prefix && i < lines.length - suffix ? kind : ''}"><small>${i + 1}</small>${esc(line) || ' '}</span>`).join('');
}

function ask(message, initial) {
  return new Promise((resolve) => {
    const prompt = document.createElement('dialog');
    prompt.className = 'skill-prompt';
    prompt.innerHTML = `<form method="dialog"><div class="dialog-head"><h3>${esc(message)}</h3><button type="button" class="close" data-prompt-cancel aria-label="关闭">${icon('close')}</button></div>${initial === undefined ? '' : `<input aria-label="文件路径" name="path" value="${esc(initial)}" required autocomplete="off">`}<div class="actions"><button type="button" class="btn" data-prompt-cancel>取消</button><button type="submit" class="btn primary" value="confirm">确认</button></div></form>`;
    prompt.addEventListener('click', (event) => event.stopPropagation());
    for (const cancel of prompt.querySelectorAll('[data-prompt-cancel]')) cancel.addEventListener('click', () => prompt.close('cancel'));
    prompt.querySelector('form').addEventListener('submit', (event) => {
      event.preventDefault();
      prompt.close('confirm');
    });
    prompt.addEventListener('close', () => { resolve(prompt.returnValue === 'confirm' ? initial === undefined ? true : prompt.querySelector('input').value : initial === undefined ? false : null); prompt.remove(); }, { once: true });
    document.body.append(prompt); prompt.showModal();
  });
}
