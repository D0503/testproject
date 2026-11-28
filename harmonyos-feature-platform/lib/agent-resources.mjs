import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, writeFile, readFile, readdir, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { engineFiles, filesHash } from './capability-versions.mjs';
export const platformRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const resourceRoot = (mode) => path.join(platformRoot, 'agent-' + mode);
export async function resourceHash(root) {
  const files = await engineFiles(root);
  if (files.some((f) => !/\.(md|json|txt)$/.test(f.name)))
    throw new Error('agent 目录只能包含 JSON、Markdown 和 TXT 资源');
  return { files, hash: filesHash(files) };
}
export async function bindResources(mode, dataRoot) {
  const source = resourceRoot(mode),
    { files, hash } = await resourceHash(source),
    root = path.join(dataRoot, 'agents', hash);
  try {
    await readFile(path.join(root, 'opencode.json'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    const temporary = root + '.' + randomUUID();
    await mkdir(temporary, { recursive: true });
    try {
      for (const f of files) {
        const file = path.join(temporary, f.name);
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, f.data, { mode: 0o600 });
      }
      try {
        await rename(temporary, root);
      } catch (e) {
        if (!['EEXIST', 'ENOTEMPTY'].includes(e.code)) throw e;
      }
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }
  return { root, hash, ...(mode === 'review' ? { reviewStrategy: 'platform-grouped-review-v1' } : {}) };
}
// 平台自身 skill 与检查点提示词由适配器统一载入；质量与证据检查点共享持续会话。
export async function pruneAgentSnapshots(dataRoot, referenced = []) {
  const root = path.join(dataRoot, 'agents');
  let names;
  try {
    names = await readdir(root);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    return [];
  }
  const used = new Set(referenced.filter(Boolean));
  const removed = [];
  for (const name of names.filter((n) => /^[a-f0-9]{64}$/.test(n))) {
    const directory = path.join(root, name);
    if (used.has(directory)) continue;
    await rm(directory, { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}
