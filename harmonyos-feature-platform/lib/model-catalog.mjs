import { resolveOpenCodeExecutable } from './backends/opencode.mjs';
import { availableModels } from './model-probe.mjs';
import { validModel } from './model-config.mjs';

export function createModelCatalog({ resolveExecutable = resolveOpenCodeExecutable, listModels = availableModels } = {}) {
  let snapshot = { ids: [], status: 'unavailable', checkedAt: null, error: '' }, pending;
  const read = () => structuredClone(snapshot);
  function refresh({ force = true } = {}) {
    if (pending) return pending;
    pending = (async () => {
      try {
        const executable = await resolveExecutable();
        const ids = [...new Set(await listModels(executable, { refresh: force }))].filter(validModel).sort();
        snapshot = { ids, status: ids.length ? 'ready' : 'empty', checkedAt: new Date().toISOString(), error: '' };
      } catch {
        // CLI stderr may contain local configuration details; expose a useful generic message.
        snapshot = { ...snapshot, status: 'unavailable', error: '无法读取 OpenCode 模型清单，请检查 CLI 安装和本机配置后重新读取。' };
      }
      return read();
    })().finally(() => { pending = null; });
    return pending;
  }
  return { read, refresh };
}
