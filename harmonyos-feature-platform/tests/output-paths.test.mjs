import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createDeliveryDirectory, safeTaskName, runTimestamp } from '../lib/output-paths.mjs';

test('上海时间目录与并发重名运行不会覆盖', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'output-paths-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const date = new Date('2026-10-13T07:29:00Z');
  assert.equal(runTimestamp(date), '2026-10-13_152900');
  const dirs = await Promise.all(
    Array.from({ length: 3 }, () => createDeliveryDirectory(root, '平行视界文档审查', date)),
  );
  assert.equal(new Set(dirs.map((d) => d.directory)).size, 3);
  assert.ok(dirs.some((d) => d.label === path.join('平行视界文档审查', '2026-10-13_152900')));
});
test('任务名称不能越出交付根目录或超过文件名长度', () => {
  assert.equal(safeTaskName('../../bad/path'), '_.._bad_path');
  assert.equal(safeTaskName('CON'), '任务_CON');
  assert.ok(Buffer.byteLength(safeTaskName('鸿'.repeat(100))) <= 180);
});
