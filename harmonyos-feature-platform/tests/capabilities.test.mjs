import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadCapabilities } from '../lib/capabilities.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'harmony-capabilities-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'capabilities'));
  const write = (name, data) => writeFile(path.join(root, name), JSON.stringify(data));
  const feature = (id) => ({ id, displayName: `特性 ${id}`, status: 'ready', scenarios: `capabilities/${id}.json` });
  await write('capabilities/registry.json', { registryVersion: '1.0', features: [feature('one')] });
  await write('capabilities/one.json', { featureId: 'one', scenarios: [{ id: 'S1', displayName: '场景一' }] });
  return { root, write, feature };
}

test('新增注册能力后下次读取自动显示；未注册文件不自动成为能力', async (t) => {
  const { root, write, feature } = await fixture(t);
  await write('capabilities/unregistered.json', { featureId: 'unregistered', scenarios: [] });
  assert.deepEqual(
    (await loadCapabilities(root)).features.map((f) => f.id),
    ['one'],
  );
  await write('capabilities/two.json', { featureId: 'two', scenarios: [{ id: 'S2', title: '新场景' }] });
  await write('capabilities/registry.json', { features: [feature('one'), feature('two')] });
  const { features } = await loadCapabilities(root);
  assert.deepEqual(
    features.map((f) => f.id),
    ['one', 'two'],
  );
  assert.equal(features[1].scenarios[0].name, '新场景');
  await write('capabilities/two.json', { featureId: 'two', scenarios: [{ id: 'S2', displayName: '修改后的场景' }] });
  assert.equal((await loadCapabilities(root)).features[1].scenarios[0].name, '修改后的场景');
});
test('场景归属不匹配时拒绝加载', async (t) => {
  const { root, write } = await fixture(t);
  await write('capabilities/one.json', { featureId: 'wrong', scenarios: [] });
  await assert.rejects(loadCapabilities(root), /不匹配/);
});
test('注册文件不能越出特性工程边界', async (t) => {
  const { root, write, feature } = await fixture(t);
  await write('capabilities/registry.json', { features: [{ ...feature('one'), scenarios: '../' }] });
  await assert.rejects(loadCapabilities(root), /必须位于/);
});
