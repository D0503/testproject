import { open, readFile, realpath, unlink } from 'node:fs/promises';
import { readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const owned = new Map();
function releaseOnExit() {
  for (const [file, token] of owned) {
    try {
      if (JSON.parse(readFileSync(file, 'utf8')).token === token) unlinkSync(file);
    } catch {}
  }
}

// O_EXCL is the inter-process exclusion boundary. Never reclaim an existing
// lock automatically: PID reuse and concurrent recovery can otherwise admit
// two writers. An ungraceful exit leaves a lock for explicit operator recovery.
export async function acquireDataLock(directory) {
  const file = path.join(await realpath(directory), '.platform.lock');
  let handle;
  try {
    handle = await open(file, 'wx', 0o600);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    let owner;
    try { owner = JSON.parse(await readFile(file, 'utf8')); } catch {}
    throw Object.assign(new Error(
      `数据目录已被锁定${Number.isSafeInteger(owner?.pid) ? `（PID ${owner.pid}）` : ''}，不能启动第二个实例。` +
      `请先停止使用该目录的服务；若此前异常退出，确认原服务及其任务进程均已停止后，手动删除锁文件再启动：${file}`,
    ), { code: 'DATA_DIRECTORY_LOCKED' });
  }
  const token = randomUUID();
  try {
    await handle.writeFile(JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString(), token }) + '\n');
  } catch (error) {
    await unlink(file);
    throw error;
  } finally {
    await handle.close();
  }
  if (!owned.size) process.once('exit', releaseOnExit);
  owned.set(file, token);
  return async () => {
    if (owned.get(file) !== token) return;
    try {
      if (JSON.parse(await readFile(file, 'utf8')).token !== token)
        throw new Error('数据目录锁已被替换，拒绝删除其他实例的锁');
      await unlink(file);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    owned.delete(file);
    if (!owned.size) process.removeListener('exit', releaseOnExit);
  };
}
