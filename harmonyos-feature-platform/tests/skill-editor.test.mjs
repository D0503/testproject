import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, access, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createSkillEditor } from '../lib/skill-editor.mjs';
import { engineFiles } from '../lib/capability-versions.mjs';
import { createApp } from '../lib/server.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'skill-editor-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const engineRoot = path.join(root, 'engine'), dataRoot = path.join(root, 'data');
  for (const file of await engineFiles(new URL('../engine', import.meta.url).pathname)) {
    const target = path.join(engineRoot, file.name); await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, file.data);
  }
  await mkdir(path.join(engineRoot, 'evals')); await writeFile(path.join(engineRoot, 'evals/keep.mjs'), '// keep');
  return { root, engineRoot, dataRoot, editor: createSkillEditor({ engineRoot, dataRoot }) };
}

test('草稿持久化，差异与应用，保留自测文件并保持应用前源码不变', async (t) => {
  const f = await fixture(t); const original = await readFile(path.join(f.engineRoot, 'SKILL.md'), 'utf8');
  assert.equal((await f.editor.state()).draft, false);
  let state = await f.editor.create();
  state = await f.editor.write({ revision: state.revision, path: 'SKILL.md', content: original + '\n编辑器测试。\n' });
  assert.equal(await readFile(path.join(f.engineRoot, 'SKILL.md'), 'utf8'), original);
  const reopened = createSkillEditor(f); assert.equal((await reopened.state()).revision, state.revision);
  const review = await reopened.review({ revision: state.revision });
  assert.equal(review.ok, true, review.errors.join('\n')); assert.equal(review.changes.length, 1);
  const applied = await reopened.apply({ revision: state.revision });
  assert.equal(applied.draft, false); assert.notEqual(applied.currentHash, state.baseHash);
  assert.equal(await readFile(path.join(f.engineRoot, 'SKILL.md'), 'utf8'), original + '\n编辑器测试。\n');
  assert.equal(await readFile(path.join(f.engineRoot, 'evals/keep.mjs'), 'utf8'), '// keep');
});

test('阻止失效修订、源版本冲突、无效 JSON、语法及引用错误', async (t) => {
  const f = await fixture(t); let state = await f.editor.create(); const stale = state.revision;
  state = await f.editor.write({ revision: state.revision, path: 'references/new.md', content: '[broken](missing.md)' });
  await assert.rejects(f.editor.write({ revision: stale, path: 'SKILL.md', content: 'stale' }), /其他页面/);
  state = await f.editor.write({ revision: state.revision, path: 'capabilities/bad.json', content: '{bad' });
  state = await f.editor.write({ revision: state.revision, path: 'scripts/bad.mjs', content: 'const =' });
  const review = await f.editor.review({ revision: state.revision }); assert.equal(review.ok, false);
  assert.ok(review.errors.some((e) => e.includes('missing.md'))); assert.ok(review.errors.some((e) => e.includes('bad.json'))); assert.ok(review.errors.some((e) => e.includes('bad.mjs')));
  await assert.rejects(f.editor.apply({ revision: state.revision }), /校验失败/);
  await writeFile(path.join(f.engineRoot, 'references/external.md'), 'external edit');
  await assert.rejects(f.editor.apply({ revision: state.revision }), /其他位置修改/);
  assert.equal((await f.editor.discard({ revision: state.revision })).draft, false);
});

test('文件操作限定 engine，拒绝越界及符号链接，支持重命名、删除和图片预览', async (t) => {
  const f = await fixture(t); let state = await f.editor.create();
  for (const name of ['../outside.md', '/tmp/out.md', '.hidden/file.md', 'a/../../out.md', 'evals/a.mjs']) await assert.rejects(f.editor.write({ revision: state.revision, path: name, content: 'bad' }), /路径无效/);
  state = await f.editor.write({ revision: state.revision, path: 'references/new.md', content: 'new' });
  state = await f.editor.move({ revision: state.revision, path: 'references/new.md', to: 'references/moved.md' });
  assert.equal((await f.editor.read('references/moved.md')).content, 'new');
  state = await f.editor.remove({ revision: state.revision, path: 'references/moved.md' });
  await assert.rejects(f.editor.read('references/moved.md'), /不存在/);
  await assert.rejects(f.editor.remove({ revision: state.revision, path: 'SKILL.md' }), /不能删除/);
  assert.ok((await f.editor.read('assets/backing.png')).image.startsWith('data:image/png;base64,'));
  await symlink(f.engineRoot, path.join(f.dataRoot, 'skill-editor/draft/link'));
  await assert.rejects(f.editor.write({ revision: state.revision, path: 'link/SKILL.md', content: 'bad' }), /符号链接/);
});

test('Skill HTTP 接口支持草稿操作并拒绝跨来源写入', async (t) => {
  const f = await fixture(t);
  const server = await createApp({ ...f, staticRoot: new URL('../dist', import.meta.url).pathname });
  t.after(async () => { await server.executor.shutdown(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/capabilities/skill`;
  const initial = await (await fetch(url)).json(); assert.equal(initial.draft, false);
  const res = await fetch(url + '/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 200); const state = await res.json(); assert.equal(state.draft, true);
  const forbidden = await fetch(url + '/discard', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://other.example' }, body: JSON.stringify({ revision: state.revision }) }); assert.equal(forbidden.status, 403);
  const file = await fetch(url + '/file?path=SKILL.md'); assert.equal(file.status, 200); assert.match((await file.json()).content, /name: harmonyos-feature-engineering/);
  const escape = await fetch(url + '/file?path=../outside.md'); assert.equal(escape.status, 400);
  const original = (await f.editor.read('SKILL.md')).content;
  const changed = await f.editor.write({ revision: state.revision, path: 'SKILL.md', content: original + '\nchanged\n' });
  const restored = await fetch(url + '/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: changed.revision, path: 'SKILL.md' }) });
  assert.equal(restored.status, 200);
  assert.notEqual((await restored.json()).revision, changed.revision);
  assert.equal((await (await fetch(url + '/file?path=SKILL.md')).json()).content, original);

});


test('新建空文件实际落盘、可重新读取和应用，且不能覆盖已有文件', async (t) => {
  const f = await fixture(t);
  let state = await f.editor.create();
  state = await f.editor.write({ revision: state.revision, path: '未命名.md', content: '', createOnly: true });
  assert.equal((await stat(path.join(f.dataRoot, 'skill-editor/draft/未命名.md'))).size, 0);
  assert.equal((await f.editor.read('未命名.md')).content, '');
  assert.ok(state.files.some((file) => file.path === '未命名.md' && file.size === 0));
  await assert.rejects(f.editor.write({ revision: state.revision, path: '未命名.md', content: 'overwrite', createOnly: true }), /文件已存在/);
  assert.equal((await f.editor.read('未命名.md')).content, '');
  const review = await f.editor.review({ revision: state.revision });
  assert.ok(review.changes.some((change) => change.path === '未命名.md' && change.kind === '新增'));
  await f.editor.apply({ revision: state.revision });
  assert.equal((await stat(path.join(f.engineRoot, '未命名.md'))).size, 0);
});

test('校验后可恢复单个文件的原版本，保留其他修改并使旧修订失效', async (t) => {
  const f = await fixture(t);
  const original = (await f.editor.read('SKILL.md')).content;
  let state = await f.editor.create();
  state = await f.editor.write({ revision: state.revision, path: 'SKILL.md', content: original + '\nfirst edit\n' });
  state = await f.editor.write({ revision: state.revision, path: 'SKILL.md', content: original + '\nsecond edit\n' });
  state = await f.editor.write({ revision: state.revision, path: 'references/keep.md', content: 'keep' });
  assert.equal((await f.editor.review({ revision: state.revision })).ok, true);
  const oldRevision = state.revision;
  const reopened = createSkillEditor(f);
  state = await reopened.restore({ revision: state.revision, path: 'SKILL.md' });
  assert.equal((await reopened.read('SKILL.md')).content, original);
  assert.equal((await reopened.read('references/keep.md')).content, 'keep');
  assert.notEqual(state.revision, oldRevision);
  await assert.rejects(reopened.apply({ revision: oldRevision }), /其他页面/);
  const review = await reopened.review({ revision: state.revision });
  assert.deepEqual(review.changes.map((c) => c.path), ['references/keep.md']);
  await reopened.apply({ revision: state.revision });
  assert.equal(await readFile(path.join(f.engineRoot, 'SKILL.md'), 'utf8'), original);
});

test('恢复使用持久化基线，支持已删除文件和移除新文件，拒绝越界和符号链接', async (t) => {
  const f = await fixture(t);
  const original = (await f.editor.read('SKILL.md')).content;
  let state = await f.editor.create();
  await writeFile(path.join(f.engineRoot, 'SKILL.md'), 'external change');
  state = await f.editor.write({ revision: state.revision, path: 'SKILL.md', content: 'draft change' });
  state = await f.editor.restore({ revision: state.revision, path: 'SKILL.md' });
  assert.equal((await f.editor.read('SKILL.md')).content, original);
  state = await f.editor.remove({ revision: state.revision, path: 'capabilities/registry.json' });
  state = await f.editor.restore({ revision: state.revision, path: 'capabilities/registry.json' });
  assert.ok((await f.editor.read('capabilities/registry.json')).content);
  state = await f.editor.write({ revision: state.revision, path: 'new.md', content: 'new' });
  state = await f.editor.restore({ revision: state.revision, path: 'new.md' });
  await assert.rejects(f.editor.read('new.md'), /不存在/);
  for (const name of ['../outside.md', 'evals/test.mjs']) await assert.rejects(f.editor.restore({ revision: state.revision, path: name }), /路径无效/);
  await assert.rejects(f.editor.restore({ revision: state.revision, path: 'missing.md' }), /不存在/);
  await assert.rejects(f.editor.restore({ revision: state.revision, path: 'assets/backing.png' }), /文本文件/);
  await symlink(f.engineRoot, path.join(f.dataRoot, 'skill-editor/draft/link'));
  await assert.rejects(f.editor.restore({ revision: state.revision, path: 'link/SKILL.md' }), /符号链接/);
});
