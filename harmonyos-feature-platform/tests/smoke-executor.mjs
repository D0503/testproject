// Optional live end-to-end test: synthetic task, no user documents or business project.
import { mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createStore } from '../lib/store.mjs';
import { createExecutor } from '../lib/executor.mjs';
import { resolveRuntimePaths } from '../lib/runtime-paths.mjs';
const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'harmony-executor-live-'));
const { engineRoot } = resolveRuntimePaths();
const store = await createStore(dataRoot);
await store.update((s) =>
  s.tasks.push({
    id: 'HE-live-check',
    name: '执行器连通性验证',
    goal: '我需要审查文档，但尚未提供审查对象或特性。请只提出需要补充的问题，等待回答；不要猜测资料，不抓取官网，不生成审查报告。',
    mode: 'review',
    feature: '',
    scenarios: [],
    target: '',
    project: '',
    sourceType: 'none',
    source: '',
    status: 'pending',
    logs: [],
    artifacts: [],
  }),
);
const executor = await createExecutor({ store, engineRoot, dataRoot, timeoutMs: 90000 });
try {
  await executor.run('HE-live-check');
  while (['queued', 'running'].includes(store.read().tasks[0].status)) await new Promise((r) => setTimeout(r, 500));
  const task = store.read().tasks[0];
  console.log(
    JSON.stringify(
      {
        status: task.status,
        questions: task.questions,
        summary: task.summary,
        error: task.status === 'failed' ? task.summary : undefined,
      },
      null,
      2,
    ),
  );
  if (task.status !== 'waiting' || !task.questions?.length) process.exitCode = 1;
} finally {
  await executor.shutdown();
}
