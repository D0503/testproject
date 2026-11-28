import { reportImage } from '../report-assets.mjs';
import { randomUUID } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createStages } from '../workflow.mjs';
import { safeTaskName } from '../output-paths.mjs';
import { ARTIFACT_TYPE_LABELS } from '../meta.mjs';
import { reject } from '../http.mjs';

// 下载文件名：{任务名}-{MMDD}-{类型中文名}.{扩展名}，任务名经目录级清洗。
// 交付目录里的真实文件名保持不变，仅影响浏览器另存为的默认名。
function downloadName(task, artifact) {
  const stamp = (task.deliveryLabel || '').match(/\d{4}-(\d{2})-(\d{2})_/);
  const date = stamp ? stamp[1] + stamp[2] : String(new Date(task.createdAt || '').getMonth() + 1).padStart(2, '0') + String(new Date(task.createdAt || '').getDate()).padStart(2, '0');
  const type = ARTIFACT_TYPE_LABELS[artifact.type] || artifact.type;
  return `${safeTaskName(task.name)}-${date}-${type}.${artifact.format}`;
}
export function createTasksService({ store, executor, taskInput }) {
  const find = (id) => {
    const task = store.read(s => s.tasks.find(item => item.id === id));
    if (!task) reject('任务不存在', 404);
    return { ...task, activity: executor.activity?.(id) || null };
  };
  const newTask = (normalized) => ({
    ...normalized,
    id: 'HE-' + randomUUID(),
    status: 'pending', stage: 0,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    stages: createStages(normalized.mode), currentStageId: null, artifacts: [],
  });
  return {
    find,
    list: ({ summary, offset = 0, limit = 100 } = {}) => {
      const all = store.read(s => summary === '1' ? s.tasks.map(({ context, executions, preflight, userReplies, ...task }) => task) : s.tasks);
      if (summary !== '1') return { tasks: all };
      offset = Number(offset); limit = Number(limit);
      if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 200) reject('分页参数无效');
      return { tasks: all.slice(offset, offset + limit).map(({ context, executions, preflight, userReplies, ...task }) => ({ ...task, activity: executor.activity?.(task.id) })), total: all.length, offset, hasMore: offset + limit < all.length };
    },
    async create(input) {
      const normalized = await taskInput(input), task = newTask(normalized);
      let validation;
      if (input.validation !== undefined) {
        if (normalized.mode !== 'review' || !input.validation || typeof input.validation !== 'object' || Array.isArray(input.validation))
          reject('仅文档审查支持关联运行验证配置');
        if (!normalized.feature) reject('同时运行验证需要指定已注册特性');
        validation = newTask(await taskInput({
          name: normalized.name.slice(0, 94) + '·运行验证',
          mode: 'development', feature: normalized.feature, model: normalized.model,
          goal: input.validation.goal, scenarios: input.validation.scenarios,
          scenarioSource: input.validation.scenarioSource, customScenario: input.validation.customScenario,
          target: input.validation.target, project: input.validation.project, device: input.validation.device,
        }));
        task.validationTaskId = validation.id;
        validation.reviewTaskId = task.id;
      }
      // Validate both configurations before persisting either task.
      await store.update((state) => state.tasks.unshift(task, ...(validation ? [validation] : [])));
      await executor.logStore.append(task.id, '任务配置已保存，等待开始执行。');
      if (validation) await executor.logStore.append(validation.id, `关联文档审查 ${task.id}，开始审查时自动提交运行验证。`);
      return task;
    },
    async run(id, reply, options) {
      const task = await executor.run(id, reply, options);
      if (task.mode !== 'review' || !task.validationTaskId) return task;
      const validation = store.read(s => s.tasks.find(item => item.id === task.validationTaskId));
      if (!validation) return { ...task, validationStartWarning: '关联运行验证任务已删除' };
      // Resuming or restarting the review must not repeat an already started validation.
      if (validation.status !== 'pending') return task;
      try {
        await executor.run(validation.id);
      } catch (error) {
        const warning = '关联运行验证未能启动：' + error.message;
        await executor.logStore.append(task.id, warning);
        return { ...task, validationStartWarning: warning };
      }
      return task;
    },
    async batch(action, ids) {
      if (
        !Array.isArray(ids) ||
        !ids.length ||
        ids.length > 200 ||
        ids.some((id) => typeof id !== 'string' || !id.trim() || id.length > 100)
      )
        reject('ids 必须为最多 200 个任务 ID 的数组');
      const results = [];
      for (const id of [...new Set(ids)]) {
        try {
          const task = action === 'cancel' ? await executor.cancel(id) : await executor.remove(id);
          results.push(action === 'cancel' ? { id, ok: true, status: task.status } : { id, ok: true, removed: true });
        } catch (error) {
          results.push({ id, ok: false, error: error.message });
        }
      }
      return { results };
    },
    async reportImage(id, artifactId, reference) {
      const task = find(id);
      const artifact = task.artifacts.find((item) => item.id === artifactId);
      if (!artifact) reject('产物不存在', 404);
      return reportImage({ task, artifact, reference });
    },
    async artifact(id, artifactId) {
      const task = find(id);
      const artifact = task.artifacts.find((item) => item.id === artifactId);
      if (!artifact) reject('产物不存在', 404);
      const root = await realpath(task.delivery),
        file = await realpath(artifact.path),
        relative = path.relative(root, file);
      if (relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative))
        reject('产物路径不可访问', 403);
      return { ...artifact, downloadName: downloadName(task, artifact), content: await readFile(file) };
    },
  };
}
