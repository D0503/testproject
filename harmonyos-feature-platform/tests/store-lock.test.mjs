import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import os from 'node:os';
import { createStore } from '../lib/store.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'store-lock-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('同一数据目录只允许一个存储实例，关闭后重新读取完整状态', async t => {
  const root = await fixture(t), first = await createStore(root);
  t.after(() => first.close());
  await first.update(s => s.tasks.push({ id: 'A' }));
  const before = await readFile(path.join(root, 'state.json'), 'utf8');
  await assert.rejects(createStore(root), { code: 'DATA_DIRECTORY_LOCKED' });
  assert.equal(await readFile(path.join(root, 'state.json'), 'utf8'), before);
  await first.close();
  const second = await createStore(root);
  t.after(() => second.close());
  await second.update(s => s.tasks.push({ id: 'B' }));
  assert.deepEqual(second.read().tasks.map(t => t.id), ['A', 'B']);
  await assert.rejects(first.update(s => s.tasks.push({ id: 'C' })), /已关闭/);
  assert.throws(() => first.read(), /已关闭/);
});

test('符号链接路径不能绕过锁，不同数据目录可独立使用', async t => {
  const root = await fixture(t), data = path.join(root, 'data'), alias = path.join(root, 'alias');
  const first = await createStore(data);
  t.after(() => first.close());
  await symlink(data, alias, 'dir');
  await assert.rejects(createStore(alias), { code: 'DATA_DIRECTORY_LOCKED' });
  const other = await createStore(path.join(root, 'other'));
  t.after(() => other.close());
  await other.update(s => s.tasks.push({ id: 'independent' }));
  assert.deepEqual(first.read().tasks, []);
});

test('关闭存储等待已接受的写入落盘，关闭期间拒绝接收新写入及新实例', async t => {
  const root = await fixture(t), first = await createStore(root);
  t.after(() => first.close());
  let resume;
  const gate = new Promise(resolve => { resume = resolve; });
  const write = first.update(async s => { await gate; s.tasks.push({ id: 'pending' }); });
  const closing = first.close();
  assert.equal(first.close(), closing);
  try {
    await assert.rejects(first.update(() => {}), /已关闭/);
    await assert.rejects(createStore(root), { code: 'DATA_DIRECTORY_LOCKED' });
  } finally { resume(); }
  await Promise.all([write, closing]);
  const second = await createStore(root);
  t.after(() => second.close());
  assert.equal(second.read().tasks[0].id, 'pending');
});

test('损坏数据启动失败会释放锁，修复后可立即重新打开', async t => {
  const root = await fixture(t), file = path.join(root, 'state.json');
  await writeFile(file, 'broken');
  await assert.rejects(createStore(root), /损坏/);
  assert.equal(await readFile(file, 'utf8'), 'broken');
  await writeFile(file, JSON.stringify({ tasks: [], uploads: [], settings: {} }));
  const store = await createStore(root);
  t.after(() => store.close());
  assert.deepEqual(store.read().tasks, []);
});

function startChild(root, action = 'hold') {
  const code = `
    import { createStore } from ${JSON.stringify(new URL('../lib/store.mjs', import.meta.url).href)};
    try {
      const store = await createStore(process.argv[1]);
      await store.update(s => s.tasks.push({ id: 'child' }));
      process.send({ acquired: true });
      if (process.argv[2] === 'exit') process.disconnect();
      else process.on('message', async () => { await store.close(); process.disconnect(); });
    } catch (error) { process.send({ code: error.code, message: error.message }); process.disconnect(); }
  `;
  return spawn(process.execPath, ['--input-type=module', '-e', code, root, action], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
}

test('独立进程不能覆盖已有实例，持有进程释放后可继续使用数据', { timeout: 10000 }, async t => {
  const root = await fixture(t), child = startChild(root);
  const exited = once(child, 'exit');
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  assert.deepEqual((await once(child, 'message'))[0], { acquired: true });
  await assert.rejects(createStore(root), { code: 'DATA_DIRECTORY_LOCKED' });
  const contender = startChild(root);
  const contenderExited = once(contender, 'exit');
  assert.equal((await once(contender, 'message'))[0].code, 'DATA_DIRECTORY_LOCKED');
  await contenderExited;
  child.send('close');
  await exited;
  const store = await createStore(root);
  t.after(() => store.close());
  assert.deepEqual(store.read().tasks, [{ id: 'child' }]);
});

test('正常进程退出自动释放锁，强制终止遗留锁不自动抢占', { timeout: 10000 }, async t => {
  const root = await fixture(t), clean = startChild(root, 'exit');
  const cleanExited = once(clean, 'exit');
  assert.deepEqual((await once(clean, 'message'))[0], { acquired: true });
  await cleanExited;
  const child = startChild(root), exited = once(child, 'exit');
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  assert.deepEqual((await once(child, 'message'))[0], { acquired: true });
  child.kill('SIGKILL');
  await exited;
  await assert.rejects(createStore(root), error => {
    assert.equal(error.code, 'DATA_DIRECTORY_LOCKED');
    assert.ok(error.message.includes(`PID ${child.pid}`));
    assert.ok(error.message.includes('手动删除锁文件'));
    assert.ok(error.message.includes(path.join(root, '.platform.lock')));
    return true;
  });
  assert.equal(JSON.parse(await readFile(path.join(root, '.platform.lock'), 'utf8')).pid, child.pid);
});

test('未写完或损坏的锁同样阻止启动，不覆盖未知持有者', async t => {
  const root = await fixture(t), file = path.join(root, '.platform.lock');
  for (const content of ['', 'invalid', JSON.stringify({ pid: process.pid })]) {
    await writeFile(file, content);
    await assert.rejects(createStore(root), { code: 'DATA_DIRECTORY_LOCKED' });
    assert.equal(await readFile(file, 'utf8'), content);
  }
});
