import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createStore } from '../lib/store.mjs';
import { createSettingsService } from '../lib/services/settings-service.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-service-'));
  const store = await createStore(root);
  t.after(async () => { await store.close(); await rm(root, {recursive:true, force:true}); });
  return { store, root, service:createSettingsService(store) };
}

test('并发部分更新保留各自字段，结果落盘且重启后不丢失', async t => {
  const f = await fixture(t);
  await Promise.all([
    f.service.save({sdk:'/fixture/sdk'}), f.service.save({output:'/fixture/output'}),
    f.service.save({studio:'/fixture/Studio', concurrency:'2'}),
  ]);
  const expected = {sdk:'/fixture/sdk', output:'/fixture/output', studio:'/fixture/Studio', concurrency:'2'};
  for (const [key,value] of Object.entries(expected)) assert.equal(f.service.read()[key],value);
  assert.deepEqual(JSON.parse(await readFile(path.join(f.root,'state.json'),'utf8')).settings, f.service.read());
  await f.store.close();
  const reopened = await createStore(f.root);
  try { for (const [key,value] of Object.entries(expected)) assert.equal(reopened.read().settings[key],value); }
  finally { await reopened.close(); }
});

test('并发更新不同模式的默认模型不会互相覆盖，返回值不能改写存储', async t => {
  const f = await fixture(t);
  const results = await Promise.all([
    f.service.save({modelDefaults:{review:'provider/new-review'}}),
    f.service.save({modelDefaults:{development:'provider/new-development'}}),
  ]);
  assert.deepEqual(f.service.read().modelDefaults, {review:'provider/new-review', development:'provider/new-development'});
  results[1].modelDefaults.review='tampered';
  assert.equal(f.service.read().modelDefaults.review,'provider/new-review');
});

test('无效并发更新回滚，不阻塞后续合法更新或重置已保存字段', async t => {
  const f = await fixture(t);
  const results=await Promise.allSettled([
    f.service.save({sdk:'/fixture/sdk'}), f.service.save({output:'relative-path'}),
    f.service.save({concurrency:'3'}),
  ]);
  assert.deepEqual(results.map(item=>item.status),['fulfilled','rejected','fulfilled']);
  assert.equal(f.service.read().sdk,'/fixture/sdk');
  assert.equal(f.service.read().output,'');
  assert.equal(f.service.read().concurrency,'3');
});
