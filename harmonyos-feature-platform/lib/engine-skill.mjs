import { mkdir, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { engineFiles, filesHash, verifyEngineSnapshot } from './capability-versions.mjs';

export const engineSkillName = 'harmonyos-feature-engineering';
export const engineSkillRoot = (workspace) => path.join(workspace, '.opencode', 'skills', engineSkillName);

export async function installEngineSkill({ workspace, source, expectedHash, requireExisting = false }) {
  const root = engineSkillRoot(workspace);
  if (expectedHash && existsSync(root)) {
    await verifyEngineSnapshot(root, expectedHash);
    return root;
  }
  if (requireExisting)
    throw Object.assign(new Error('任务绑定的能力快照缺失，不能从当前源码重建旧快照；请使用当前版本重新执行'), {codeCategory:'version'});
  const files = await engineFiles(source);
  const hash = filesHash(files);
  if (expectedHash && hash !== expectedHash)
    throw Object.assign(new Error('能力版本快照已变化，请使用当前版本重新执行'), {codeCategory:'version'});
  const entry = files.find((file) => file.name === 'SKILL.md');
  if (!entry || !new RegExp(`^name: ${engineSkillName}\\s*$`, 'm').test(entry.data.toString()))
    throw new Error('engine SKILL.md 的 name 必须为 ' + engineSkillName);
  if (existsSync(root)) {
    await verifyEngineSnapshot(root, hash);
    return root;
  }
  try {
    for (const file of files) {
      const target = path.join(root, file.name);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, file.data, { flag: 'wx', mode: 0o600 });
    }
    await verifyEngineSnapshot(root, hash);
    return root;
  } catch (error) {
    await removeEngineSkill(workspace);
    throw error;
  }
}

export async function removeEngineSkill(workspace) {
  await rm(engineSkillRoot(workspace), { recursive: true, force: true });
}
