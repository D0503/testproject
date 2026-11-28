import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { sdkInfo } from '../engine/scripts/lib/development-project.mjs';
import { sdkDeclarationFiles, sdkProfileErrors } from '../engine/scripts/lib/sdk-declarations.mjs';
import { loadCapability } from '../engine/scripts/lib/capability-tools.mjs';

test('SDK声明通配符支持跨目录、零层目录、去重，并不读取外部链接', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sdk-probe-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const api = path.join(root, 'openharmony/ets/api');
  await mkdir(api, { recursive: true });
  await writeFile(path.join(root, 'sdk-pkg.json'), JSON.stringify({ apiVersion: 26 }));
  await writeFile(path.join(api, '@ohos.enterprise.adminManager.d.ts'), 'export namespace adminManager {}');
  await writeFile(path.join(root, 'root.d.ts'), 'root');
  await symlink(os.tmpdir(), path.join(root, 'outside'));
  const patterns = ['**/@ohos.enterprise.*.d.ts', 'openharmony/ets/api/@ohos.enterprise.adminManager.d.ts', '**/root.?.ts'];
  const files = await sdkDeclarationFiles(root, patterns);
  assert.equal(files.length, 2);
  assert.ok(files.includes(path.join(root, 'root.d.ts')));
  const result = await sdkInfo(root, root, { requiredDeclarationGlobs: patterns, requiredSymbols: ['adminManager'] });
  assert.equal(result.status, 'available');
  assert.equal(result.declarations.length, 2);
  assert.ok(result.declarations.every(item => /^[a-f0-9]{64}$/.test(item.sha256)));
  assert.equal((await sdkInfo(root, root, { requiredDeclarationGlobs: ['**/missing.d.ts'], requiredSymbols: [] })).status, 'incomplete');
  assert.equal((await sdkInfo(root, root, { requiredDeclarationGlobs: patterns, requiredSymbols: ['missingSymbol'] })).status, 'incomplete');
});

test('缺少SDK配置或声明数组时返回明确配置错误，不抛空指针', async () => {
  for (const profile of [undefined, {}, { requiredSymbols: [] }, { requiredDeclarationGlobs: [], requiredSymbols: [] },
    { requiredDeclarationGlobs: ['../outside'], requiredSymbols: [] }]) {
    const result = await sdkInfo('/unused', '/unused', profile);
    assert.equal(result.status, 'invalid');
    assert.match(result.error, /sdk/);
  }
});

test('已注册能力包每条路线都提供合法SDK配置，3DGS包含native和ArkTS声明入口', async () => {
  const root = new URL('../engine/', import.meta.url).pathname;
  for (const id of ['immersive-light', 'easygo-parallel', 'live-form', 'float-view', 'enterprise-device-management', 'spatial-recon-3dgs']) {
    const capability = await loadCapability(root, id);
    for (const route of capability.scenariosData.routes) assert.deepEqual(sdkProfileErrors(route.sdk), []);
  }
  const spatial = await loadCapability(root, 'spatial-recon-3dgs');
  assert.ok(spatial.scenariosData.routes[0].sdk.requiredDeclarationGlobs.some(value => value.endsWith('spatial_recon_interface.h')));
  assert.ok(spatial.scenariosData.routes[1].sdk.requiredDeclarationGlobs.some(value => value.endsWith('spatialRender.d.ts')));
});

test('能力包加载时拒绝缺失SDK声明配置，并指出具体路线', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sdk-contract-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const capability = await loadCapability(new URL('../engine/', import.meta.url).pathname, 'spatial-recon-3dgs');
  const feature = { ...capability.feature };
  delete feature.routingReference;
  await mkdir(path.join(root, 'capabilities/spatial-recon-3dgs'), { recursive: true });
  await writeFile(path.join(root, 'capabilities/registry.json'), JSON.stringify({ registryVersion: '1.0', features: [feature] }));
  const document = structuredClone(capability.scenariosData);
  delete document.routes[0].sdk.requiredDeclarationGlobs;
  await writeFile(path.join(root, feature.scenarios), JSON.stringify(document));
  await assert.rejects(loadCapability(root, feature.id), /route route-c-ndk-recon.sdk.requiredDeclarationGlobs/);
});
