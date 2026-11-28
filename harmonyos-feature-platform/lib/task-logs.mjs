import { mkdir, writeFile, rename, appendFile, stat, open, unlink, copyFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
const taskKey = (id) => {
  if (typeof id !== 'string' || !/^HE-[a-zA-Z0-9-]+$/.test(id)) throw new Error('任务 ID 无效');
  return id;
};
export async function createTaskLogs(dataRoot) {
  const root = path.join(dataRoot, 'logs');
  await mkdir(root, { recursive: true, mode: 0o700 });
  const queues = new Map();
  const prepared = new Set();
  const file = (id) => path.join(root, taskKey(id) + '.ndjson');
  const serial = (id, fn) => {
    const next = (queues.get(id) || Promise.resolve()).then(fn);
    queues.set(
      id,
      next.catch(() => {}),
    );
    return next;
  };
  const warning = (id, message, position) => ({id:`recovery-${id}-${position}`, time:new Date().toISOString(),
    message, stageId:null, level:'error', runId:null});
  async function prepare(id) {
    if (prepared.has(id)) return;
    let handle;
    try { handle = await open(file(id), 'r+'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; prepared.add(id); return; }
    try {
      const size = (await handle.stat()).size;
      if (size) {
        let end = size, boundary = size;
        const buffer = Buffer.alloc(64 * 1024);
        while (end > 0) {
          const start = Math.max(0, end - buffer.length);
          const {bytesRead} = await handle.read(buffer, 0, end - start, start);
          const newline = buffer.subarray(0, bytesRead).lastIndexOf(10);
          if (newline >= 0) { boundary = start + newline + 1; break; }
          end = start; boundary = 0;
        }
        if (boundary < size) {
          const backup = file(id) + '.recovery-' + randomUUID() + '.bak';
          await copyFile(file(id), backup);
          await handle.truncate(boundary);
          await appendFile(file(id), JSON.stringify(warning(id,
            '检测到未写完的日志尾行，原文件已备份到 ' + backup + '，后续日志已恢复。', boundary)) + '\n');
        }
      }
      prepared.add(id);
    } finally { await handle.close(); }
  }
  return {
    append(id, message, { stageId = null, level = 'info', time = new Date().toISOString(), runId = null } = {}) {
      return serial(id, async () => {
        await prepare(id);
        try { await appendFile(
          file(id),
          JSON.stringify({ id: randomUUID(), time, message: String(message).slice(0, 16000), stageId, level, runId }) +
            '\n',
          { mode: 0o600 },
        ); } catch (error) { prepared.delete(id); throw error; }
      });
    },
    async migrate(id, logs) {
      return serial(id, async () => {
        try {
          await stat(file(id));
          return;
        } catch (e) {
          if (e.code !== 'ENOENT') throw e;
        }
        const temp = file(id) + '.tmp';
        await writeFile(
          temp,
          logs
            .map((log, i) => JSON.stringify({ ...log, id: 'legacy-' + i, stageId: null, level: 'info', runId: null }))
            .join('\n') + (logs.length ? '\n' : ''),
          { mode: 0o600 },
        );
        await rename(temp, file(id));
      });
    },
    async read(id, { cursor = 0, limit = 200, stageId } = {}) {
      if (!Number.isSafeInteger(cursor) || cursor < 0 || !Number.isInteger(limit) || limit < 1 || limit > 500)
        throw Object.assign(new Error('日志游标或数量无效'), { status: 400 });
      return serial(id, async () => {
        await prepare(id);
        let handle;
        try {
          handle = await open(file(id), 'r');
        } catch (e) {
          if (e.code === 'ENOENT') return { logs: [], cursor: 0, hasMore: false };
          throw e;
        }
        try {
          const size = (await handle.stat()).size;
          if (cursor > size) throw Object.assign(new Error('日志游标超过文件长度'), { status: 400 });
          const buffer = Buffer.alloc(Math.min(size - cursor, 512 * 1024));
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, cursor);
          let consumed = 0;
          const logs = [];
          while (consumed < bytesRead && logs.length < limit) {
            const end = buffer.indexOf(10, consumed);
            if (end < 0 || end >= bytesRead) {
              if (consumed > 0) break; // Read this split line intact on the next page.
              // Skip an oversized damaged line in bounded chunks, never return
              // the same cursor forever. Preserve the original file for diagnosis.
              let position = cursor + bytesRead;
              const chunk = Buffer.alloc(64 * 1024);
              while (position < size) {
                const result = await handle.read(chunk, 0, Math.min(chunk.length, size-position), position);
                if (!result.bytesRead) break;
                const newline = chunk.subarray(0,result.bytesRead).indexOf(10);
                position += newline < 0 ? result.bytesRead : newline + 1;
                if (newline >= 0) break;
              }
              logs.push(warning(id, '日志记录过长或不完整，已跳过；原始内容保留在日志文件中。', cursor+consumed));
              consumed = position-cursor; break;
            }
            let log;
            try {
              log = JSON.parse(buffer.subarray(consumed, end).toString('utf8'));
              if (!log || typeof log.message !== 'string' || typeof log.time !== 'string') throw new Error('无效日志记录');
            } catch {
              logs.push(warning(id, '发现损坏的日志记录，已跳过；原始内容保留在日志文件中。', cursor+consumed));
              consumed=end+1; continue;
            }
            consumed = end + 1;
            if (!stageId || log.stageId === stageId) logs.push(log);
          }
          return { logs, cursor: cursor + consumed, hasMore: cursor + consumed < size };
        } finally {
          await handle.close();
        }
      });
    },
    remove(id) {
      return serial(id, async () => {
        await unlink(file(id)).catch((e) => {
          if (e.code !== 'ENOENT') throw e;
        });
        for (const name of await readdir(root))
          if (name.startsWith(taskKey(id) + '.ndjson.recovery-') && /\.recovery-[a-f0-9-]{36}\.bak$/.test(name))
            await unlink(path.join(root,name));
        prepared.delete(id);
      });
    },
    async flush() {
      await Promise.all(queues.values());
    },
  };
}
