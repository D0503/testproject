import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, access } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { loadCapabilities } from '../lib/capabilities.mjs';
import { bindEngine, listEngineVersions, verifyEngineSnapshot } from '../lib/capability-versions.mjs';
async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cap-versions-')),
    engineRoot = path.join(root, 'engine'),
    dataRoot = path.join(root, 'data');
  await mkdir(path.join(engineRoot, 'capabilities/demo'), { recursive: true });
  await writeFile(path.join(engineRoot, 'SKILL.md'), 'skill');
  const registry = {
    features: [
      {
        id: 'demo',
        displayName: 'Demo',
        scenarios: 'capabilities/demo/scenarios.json',
        packageVersion: '1.0.0',
        schemaVersion: '1.0',
      },
    ],
  };
  await writeFile(path.join(engineRoot, 'capabilities/registry.json'), JSON.stringify(registry));
  await writeFile(
    path.join(engineRoot, 'capabilities/demo/scenarios.json'),
    JSON.stringify({ featureId: 'demo', scenarios: [{ id: 'S1' }] }),
  );
  await writeFile(path.join(engineRoot, 'capabilities/demo/routing.md'), 'route');
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, engineRoot, dataRoot, registry };
}
test('语义版本与协议校验，能力目录资料变化会改变内容摘要', async (t) => {
  const f = await fixture(t);
  const first = (await loadCapabilities(f.engineRoot)).features[0];
  assert.equal(first.packageVersion, '1.0.0');
  await writeFile(path.join(f.engineRoot, 'capabilities/demo/routing.md'), 'new route');
  assert.notEqual((await loadCapabilities(f.engineRoot)).features[0].packageHash, first.packageHash);
  f.registry.features[0].packageVersion = 'one';
  await writeFile(path.join(f.engineRoot, 'capabilities/registry.json'), JSON.stringify(f.registry));
  await assert.rejects(loadCapabilities(f.engineRoot), /语义版本/);
  f.registry.features[0].packageVersion = '1.0.0';
  f.registry.features[0].schemaVersion = '9.0';
  await writeFile(path.join(f.engineRoot, 'capabilities/registry.json'), JSON.stringify(f.registry));
  await assert.rejects(loadCapabilities(f.engineRoot), /不兼容/);
});
test('绑定只记录哈希和版本元数据，不创建中央文件副本；历史来自任务记录', async t => {
  const f=await fixture(t), capabilities=await loadCapabilities(f.engineRoot);
  const first=await bindEngine({...f,capabilities,platformVersion:'0.7.0'});
  const same=await bindEngine({...f,capabilities,platformVersion:'0.7.0'});
  assert.equal(first.engineHash,same.engineHash);
  await verifyEngineSnapshot(f.engineRoot,first.engineHash);
  await assert.rejects(access(path.join(f.dataRoot,'engines')),{code:'ENOENT'});
  await writeFile(path.join(f.engineRoot,'SKILL.md'),'new skill');
  const next=await bindEngine({...f,capabilities:await loadCapabilities(f.engineRoot),platformVersion:'0.7.0'});
  assert.notEqual(next.engineHash,first.engineHash);
  await assert.rejects(verifyEngineSnapshot(f.engineRoot,first.engineHash),/已变化/);
  const versions=listEngineVersions([{capabilityBinding:next,executions:[{capabilityBinding:first},{capabilityBinding:next}]}]);
  assert.equal(versions.length,2);
  assert.ok(versions.some(item=>item.engineHash===first.engineHash));
});
test('版本哈希排除 evals 测试目录，修改测试不改变执行版本', async (t) => {
  const f = await fixture(t);
  await mkdir(path.join(f.engineRoot, 'evals'), { recursive: true });
  await writeFile(path.join(f.engineRoot, 'evals', 'run-demo-tests.mjs'), 'assert("fixture")');
  const caps = await loadCapabilities(f.engineRoot);
  const first = await bindEngine({ ...f, capabilities: caps, platformVersion: '0.7.0' });
  await verifyEngineSnapshot(f.engineRoot,first.engineHash);
  await writeFile(path.join(f.engineRoot, 'evals', 'run-demo-tests.mjs'), '// 修改测试不应影响执行版本');
  const afterTestEdit = await bindEngine({ ...f, capabilities: caps, platformVersion: '0.7.0' });
  assert.equal(afterTestEdit.engineHash, first.engineHash, '测试文件变化不改变绑定版本');
  await verifyEngineSnapshot(f.engineRoot, first.engineHash);
  await mkdir(path.join(f.engineRoot, 'scripts'), { recursive: true });
  await writeFile(path.join(f.engineRoot, 'scripts', 'tool.mjs'), 'export const tool = 1;');
  const afterCodeEdit = await bindEngine({
    ...f,
    capabilities: await loadCapabilities(f.engineRoot),
    platformVersion: '0.7.0',
  });
  assert.notEqual(afterCodeEdit.engineHash, first.engineHash, '脚本变化仍生成新执行版本');
});
test('版本绑定拒绝符号链接', async (t) => {
  const f = await fixture(t);
  await symlink('/etc/passwd', path.join(f.engineRoot, 'link'));
  await assert.rejects(
    bindEngine({ ...f, capabilities: await loadCapabilities(f.engineRoot), platformVersion: '0.7.0' }),
    /符号链接/,
  );
});
