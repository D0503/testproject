import {readFile, writeFile, rename, unlink} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {engineFiles, filesHash, verifyEngineSnapshot} from './capability-versions.mjs';
import {engineSkillRoot} from './engine-skill.mjs';
import {checkCheckpoint} from './workflow.mjs';

const target = 'scripts/verify-development.mjs';
const before = `      const value = info.exitCode === 0 ? parseDevecoJson(info.stdout).value : null;\n      const stamp = value?.updateTime == null ? null : JSON.stringify([value.name,value.versionCode,value.installTime,value.updateTime]);`;
const after = `      let value = null;
      if (info.exitCode === 0) {
        try { value = parseDevecoJson(info.stdout).value; }
        catch {
          // An unrecognised CLI suffix must not turn a successful installation
          // into a failed verification or establish an unverified cache entry.
          await appendCommandEvidence(evidence, evidenceDirectory, 'device_log', 'device-app-info-unparsed.log', info,
            '设备应用信息无法解析，本次不复用安装记录；原始输出供排查。');
        }
      }
      const stamp = value?.updateTime == null ? null : JSON.stringify([value.name,value.versionCode,value.installTime,value.updateTime]);`;

// Migrate only this exact platform repair, preserving and verifying all prior checkpoints.
export async function upgradeAppInfoFix({engineRoot, task, commit}) {
  const root = engineSkillRoot(task.workspace), oldHash = task.capabilityBinding.engineHash;
  await verifyEngineSnapshot(root, oldHash);
  const [current, snapshot] = await Promise.all([engineFiles(engineRoot), engineFiles(root)]);
  const newHash = filesHash(current);
  const old = new Map(snapshot.map(file => [file.name,file]));
  if (current.length !== snapshot.length || current.some(file => file.name !== target && old.get(file.name)?.sha256 !== file.sha256)) return null;
  const source = current.find(file => file.name === target), previous = old.get(target);
  if (!source || !previous || source.sha256 === previous.sha256) return null;
  const previousText = previous.data.toString('utf8');
  if (!previousText.includes(before) || previousText.replace(before,after) !== source.data.toString('utf8')) return null;
  for (const stage of task.stages || []) if (stage.status === 'completed') await checkCheckpoint(stage);
  const file = path.join(root,target), temporary = file + '.' + randomUUID() + '.tmp';
  async function replace(bytes) {
    try {await writeFile(temporary,bytes,{mode:0o600,flag:'wx'});await rename(temporary,file);}
    finally {await unlink(temporary).catch(error => {if (error.code !== 'ENOENT') throw error;});}
  }
  await replace(source.data);
  try {
    await verifyEngineSnapshot(root,newHash);
    if (filesHash(await engineFiles(engineRoot)) !== newHash) throw new Error('能力工程在修复期间变化');
    await commit({oldHash,newHash});
  } catch(error) {
    await replace(previous.data);
    throw error;
  }
  return {oldHash,newHash};
}
