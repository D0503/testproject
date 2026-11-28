import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { taskModelDefaults } from './model-config.mjs';
import { acquireDataLock } from './data-lock.mjs';
export const defaults = {
  backend: 'OpenCode',
  sdk: '',
  studio: '',
  output: '',
  concurrency: '1',
  // 默认模型随环境设置可改（网页端配置），内置值仅为发布机器的初始基线；
  // modelChoices 是额外的模型预设列表，创建任务时可直接选择。
  modelDefaults: { review: taskModelDefaults.review, development: taskModelDefaults.development },
  modelChoices: [],
};
export async function createStore(directory) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const release = await acquireDataLock(directory);
  try {
    await mkdir(path.join(directory, 'uploads'), { recursive: true, mode: 0o700 });
    const file = path.join(directory, 'state.json');
    let state;
    try {
      state = JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('数据文件无法读取或已损坏，请检查 state.json，服务不会覆盖它。');
      state = { tasks: [], uploads: [], settings: { ...defaults } };
    }
    if (!Array.isArray(state.tasks) || !Array.isArray(state.uploads) || !state.settings)
      throw new Error('本地数据结构无效');
    state.settings = Object.fromEntries(
      Object.entries(defaults).map(([key, value]) => [key, state.settings[key] ?? value]),
    );
    let queue = Promise.resolve(), closing;
    const assertOpen = () => {
      if (closing) throw new Error('数据存储已关闭');
    };
    return {
      read: (select = (value) => value) => {
        assertOpen();
        return structuredClone(select(state));
      },
      update(fn) {
        if (closing) return Promise.reject(new Error('数据存储已关闭'));
        const next = queue.then(async () => {
          const draft = structuredClone(state),
            result = await fn(draft);
          const temporary = file + '.' + randomUUID() + '.tmp';
          try {
            await writeFile(temporary, JSON.stringify(draft, null, 2), { mode: 0o600 });
            await rename(temporary, file);
          } catch (error) {
            await unlink(temporary).catch(() => {});
            throw error;
          }
          state = draft;
          return result;
        });
        queue = next.catch(() => {});
        return next;
      },
      close() {
        // Prevent new updates immediately, but drain accepted writes before the
        // next process can acquire this directory and read its state.
        closing ||= queue.then(release);
        return closing;
      },
      directory,
    };
  } catch (error) {
    await release();
    throw error;
  }
}
