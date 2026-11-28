import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, symlink, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { reportImage } from '../lib/report-assets.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'report-image-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const delivery = path.join(root, 'delivery'), report = path.join(delivery, 'feature/report.md');
  await mkdir(path.join(delivery, 'feature/screenshots'), { recursive: true });
  const bytes = Buffer.from([137,80,78,71,13,10,26,10]);
  await writeFile(path.join(delivery, 'feature/screenshots/截图 1.png'), bytes);
  await writeFile(path.join(delivery, 'shared.png'), bytes);
  await writeFile(report, '# 报告\n![截图](<screenshots/%E6%88%AA%E5%9B%BE%201.png>)\n<img src="../shared.png" width="240">');
  return { root, delivery, report, bytes, task: { delivery }, artifact: { path: report, format: 'md' } };
}
test('按报告解析 Markdown 和 HTML 图片引用，兼容编码、空格和上级目录', async (t) => {
  const f = await fixture(t);
  const image = await reportImage({ ...f, reference: 'screenshots/%E6%88%AA%E5%9B%BE%201.png' });
  assert.equal(image.type, 'image/png'); assert.deepEqual(image.content, f.bytes);
  assert.deepEqual((await reportImage({ ...f, reference: '../shared.png' })).content, f.bytes);
});
test('拒绝越界、符号链接、未引用图片、不支持格式及损坏编码', async (t) => {
  const f = await fixture(t);
  await writeFile(path.join(f.delivery, 'unreferenced.png'), f.bytes);
  await assert.rejects(reportImage({ ...f, reference: '../unreferenced.png' }), /未引用/);
  await assert.rejects(reportImage({ ...f, reference: '../../outside.png' }), /不可访问/);
  await assert.rejects(reportImage({ ...f, reference: '%ZZ.png' }), /编码无效/);
  await assert.rejects(reportImage({ ...f, reference: 'https://example.com/a.png' }), /不支持/);
  await writeFile(path.join(f.root, 'outside.png'), f.bytes);
  await symlink(path.join(f.root, 'outside.png'), path.join(f.delivery, 'feature/link.png'));
  await writeFile(f.report, '![link](link.png)\n![svg](a.svg)\n![missing](missing.png)');
  await writeFile(path.join(f.delivery, 'feature/a.svg'), '<svg/>');
  await assert.rejects(reportImage({ ...f, reference: 'link.png' }), /不可访问/);
  await assert.rejects(reportImage({ ...f, reference: 'a.svg' }), /不支持/);
  await assert.rejects(reportImage({ ...f, reference: 'missing.png' }), /不存在/);
});

test('报告截图 HTTP 接口返回图片类型，拒绝未引用文件', async (t) => {
  const f = await fixture(t);
  const { createStore } = await import('../lib/store.mjs');
  const { createApp } = await import('../lib/server.mjs');
  const store = await createStore(path.join(f.root, 'data'));
  await store.update((state) => state.tasks.push({ id: 'HE-image', status: 'done', mode: 'review', delivery: f.delivery, artifacts: [{ ...f.artifact, id: 'report' }] }));
  await store.close();
  const server = await createApp({ dataRoot: path.join(f.root, 'data'), engineRoot: new URL('../engine', import.meta.url).pathname, staticRoot: new URL('../dist', import.meta.url).pathname });
  t.after(async () => { await server.executor.shutdown(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/tasks/HE-image/artifacts/report/image?path=`;
  const response = await fetch(base + encodeURIComponent('screenshots/%E6%88%AA%E5%9B%BE%201.png'));
  assert.equal(response.status, 200); assert.equal(response.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), f.bytes);
  const forbidden = await fetch(base + encodeURIComponent('../../outside.png'));
  assert.equal(forbidden.status, 403);
});
