import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, rm, access } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { resolveRuntimePaths } from '../lib/runtime-paths.mjs';
import { loadCapabilities } from '../lib/capabilities.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('迁移到带空格的新目录后，无旁边能力工程仍能加载全部能力和素材', async (t) => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'harmony-portable-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const migrated = path.join(temporary, '迁移目录 with spaces', 'platform');
  await mkdir(migrated, { recursive: true });
  await cp(path.join(root, 'engine'), path.join(migrated, 'engine'), { recursive: true });
  const paths = resolveRuntimePaths(migrated, {});
  assert.equal(paths.engineRoot, path.join(migrated, 'engine'));
  assert.equal((await loadCapabilities(paths.engineRoot)).features.length, 4);
  await access(path.join(paths.engineRoot, 'assets/backing.png'));
  await access(path.join(paths.engineRoot, 'references/review/report-contract.md'));
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [path.join(paths.engineRoot, 'scripts/list-capabilities.mjs')],
    { cwd: temporary },
  );
  assert.match(stdout, /easygo-parallel/);
});
test('能力工程与数据目录固定为平台内置目录，环境变量不再外置', () => {
  const paths = resolveRuntimePaths('/portable/platform');
  assert.equal(paths.engineRoot, path.join('/portable/platform', 'engine'));
  assert.equal(paths.dataRoot, path.join('/portable/platform', 'data'));
});
