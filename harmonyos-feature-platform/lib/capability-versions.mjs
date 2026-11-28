import { readFile, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
export const supportedCapabilitySchema = '1.0';
export const validVersion = (value) =>
  typeof value === 'string' &&
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/.test(value);
const digest = (data) => createHash('sha256').update(data).digest('hex');
// 运行快照与版本哈希的排除清单：evals 是能力工程的自测，不参与执行，
// 修改测试不应改变任务绑定的执行版本；脚本、能力、引用文档和资源均保留。
const SNAPSHOT_IGNORED = ['.git', '.DS_Store', 'node_modules', 'outputs', 'data', 'release', 'evals'];
export async function engineFiles(engineRoot) {
  const root = await realpath(engineRoot),
    files = [];
  let size = 0;
  async function walk(dir) {
    for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name, 'en'),
    )) {
      if (SNAPSHOT_IGNORED.includes(entry.name)) continue;
      if (entry.isSymbolicLink()) throw new Error('能力工程不允许符号链接：' + entry.name);
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile()) {
        const data = await readFile(file);
        size += data.length;
        if (size > 128 * 1024 * 1024 || files.length >= 10000) throw new Error('能力工程超过版本快照大小限制');
        files.push({ name: path.relative(root, file).split(path.sep).join('/'), data, sha256: digest(data) });
      }
    }
  }
  await walk(root);
  return files;
}
export const filesHash = (files) =>
  digest(
    JSON.stringify(
      files.map((f) => ({ path: f.name, sha256: f.sha256 })).sort((a, b) => a.path.localeCompare(b.path, 'en')),
    ),
  );
export async function packageFingerprint(engineRoot, feature) {
  const root = await realpath(engineRoot),
    scene = await realpath(path.resolve(root, feature.scenarios));
  const relative = path.relative(root, scene);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
    throw new Error('能力文件必须位于特性工程目录内');
  let directory = path.dirname(scene);
  if (directory === path.join(root, 'capabilities'))
    return digest(JSON.stringify(feature) + '\n' + (await readFile(scene, 'utf8')));
  const files = await engineFiles(directory);
  return digest(JSON.stringify(feature) + '\n' + filesHash(files));
}
export async function bindEngine({ engineRoot, capabilities, platformVersion }) {
  const engineHash = filesHash(await engineFiles(engineRoot));
  const { loadCapabilities } = await import('./capabilities.mjs');
  const current = await loadCapabilities(engineRoot);
  if (JSON.stringify(current.features.map(f => [f.id, f.packageHash])) !==
      JSON.stringify(capabilities.features.map(f => [f.id, f.packageHash])))
    throw new Error('能力包在读取期间变化，请稍后重试');
  return {
    schemaVersion: '1.0',
    engineHash,
    registryVersion: capabilities.registryVersion,
    platformVersion,
    features: capabilities.features.map((f) => ({
      id: f.id,
      packageVersion: f.packageVersion,
      packageHash: f.packageHash,
      schemaVersion: f.schemaVersion,
    })),
    createdAt: new Date().toISOString(),
  };
}
export async function verifyEngineSnapshot(engineRoot, expectedHash) {
  if (filesHash(await engineFiles(engineRoot)) !== expectedHash)
    throw Object.assign(new Error('能力版本快照已变化，不能继续执行'), { codeCategory: 'version' });
}
export function listEngineVersions(tasks) {
  const bindings = tasks.flatMap(task => [...(task.executions || []).map(run => run.capabilityBinding), task.capabilityBinding]).filter(Boolean);
  return [...new Map(bindings.map(binding => [binding.engineHash, binding])).values()]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
