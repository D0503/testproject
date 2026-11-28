import test from 'node:test';
import assert from 'node:assert/strict';
import { createTaskInput } from '../lib/task-input.mjs';
import { createTasksService } from '../lib/services/tasks-service.mjs';

function fixture() {
  const state = { tasks: [], settings: { modelDefaults: { review: 'p/review', development: 'p/dev' } } };
  const store = {
    read: (select = s => s) => structuredClone(select(state)),
    update: async (mutate) => mutate(state),
  };
  const calls = [], logs = [], failures = new Set();
  const executor = {
    logStore: { append: async (...args) => logs.push(args) },
    run: async (id) => {
      calls.push(id);
      if (failures.has(id)) throw new Error('运行前检查未通过');
      state.tasks.find(t => t.id === id).status = 'queued';
      return store.read(s => s.tasks.find(t => t.id === id));
    },
  };
  const taskInput = createTaskInput({ store, capabilities: async () => ({ features: [
    { id: 'feature', status: 'ready', scenarios: [{ id: 'S1' }] },
    { id: 'unready', status: 'planned', scenarios: [{ id: 'S1' }] },
  ] }) });
  const service = createTasksService({ store, executor, taskInput });
  const input = {
    name: '文档审查', goal: '检查文档质量', mode: 'review', feature: 'feature',
    validation: { goal: '验证按钮点击效果', scenarios: ['S1'], target: 'demo', device: '模拟器（待检测）' },
  };
  return { state, service, calls, logs, failures, input };
}

test('关联任务一次保存，同特性同模型但目标、阶段与报告独立', async () => {
  const f = fixture(), review = await f.service.create(f.input);
  const validation = f.service.find(review.validationTaskId);
  assert.equal(f.state.tasks.length, 2);
  assert.equal(review.mode, 'review');
  assert.equal(validation.mode, 'development');
  assert.equal(validation.reviewTaskId, review.id);
  assert.equal(validation.feature, review.feature);
  assert.equal(validation.model, review.model);
  assert.equal(validation.goal, f.input.validation.goal);
  assert.deepEqual(validation.scenarios, ['S1']);
  assert.equal(validation.target, 'demo');
  assert.notDeepEqual(validation.stages, review.stages);
  assert.deepEqual(validation.artifacts, []);
  assert.equal(validation.sourceType, 'none');
  assert.equal(review.status, 'pending');
  assert.equal(f.calls.length, 0);
  await f.service.run(review.id);
  assert.deepEqual(f.calls, [review.id, validation.id]);
  await f.service.run(review.id);
  assert.deepEqual(f.calls, [review.id, validation.id, review.id], '恢复审查不重复提交验证');
});

test('运行验证配置无效时两个任务均不保存；未勾选保持单任务', async () => {
  const f = fixture();
  const invalid = [
    { ...f.input, feature: '' },
    { ...f.input, feature: 'unready' },
    { ...f.input, validation: { ...f.input.validation, scenarios: ['unknown'] } },
    { ...f.input, validation: { ...f.input.validation, goal: '超'.repeat(3001) } },
    { ...f.input, validation: { ...f.input.validation, target: 'existing', project: 'relative' } },
    { ...f.input, validation: false },
  ];
  for (const input of invalid) {
    await assert.rejects(f.service.create(input));
    assert.equal(f.state.tasks.length, 0);
  }
  const { validation, ...plain } = f.input;
  const review = await f.service.create(plain);
  assert.equal(f.state.tasks.length, 1);
  assert.equal(review.validationTaskId, undefined);
  await f.service.run(review.id);
  assert.deepEqual(f.calls, [review.id]);
});

test('审查启动失败不启动验证，验证失败不影响审查，单独启动验证不启动审查', async () => {
  const f = fixture(), review = await f.service.create(f.input), childId = review.validationTaskId;
  f.failures.add(review.id);
  await assert.rejects(f.service.run(review.id));
  assert.deepEqual(f.calls, [review.id]);
  f.failures.delete(review.id); f.failures.add(childId);
  const result = await f.service.run(review.id);
  assert.equal(result.status, 'queued');
  assert.match(result.validationStartWarning, /关联运行验证未能启动/);
  assert.ok(f.logs.some(([, message]) => message.includes('关联运行验证未能启动')));
  f.failures.delete(childId); f.calls.length = 0;
  await f.service.run(childId);
  assert.deepEqual(f.calls, [childId]);
});

test('已取消或已完成验证不会随审查重新执行；删除验证后审查仍可执行', async () => {
  const f = fixture(), review = await f.service.create(f.input);
  for (const status of ['cancelled', 'done', 'waiting', 'failed', 'running', 'paused']) {
    f.state.tasks.find(t => t.id === review.validationTaskId).status = status;
    f.calls.length = 0;
    await f.service.run(review.id);
    assert.deepEqual(f.calls, [review.id]);
  }
  f.state.tasks = f.state.tasks.filter(t => t.id !== review.validationTaskId);
  assert.match((await f.service.run(review.id)).validationStartWarning, /已删除/);
});


test('关联运行验证支持自定义场景并保留原始描述', async () => {
  const f = fixture();
  const review = await f.service.create({ ...f.input, validation: {
    goal: '验证倒计时', scenarioSource: 'custom', customScenario: '启动倒计时后可以停止', target: 'demo',
  } });
  const validation = f.service.find(review.validationTaskId);
  assert.equal(validation.scenarioSource, 'custom');
  assert.equal(validation.customScenario, '启动倒计时后可以停止');
  assert.deepEqual(validation.scenarios, ['CUSTOM-S001']);
  assert.equal(validation.feature, review.feature);
});


test('运行验证目标选填，按已有场景补全；审查目标仍然必填', async () => {
  const f = fixture();
  const review = await f.service.create({ ...f.input, validation: { ...f.input.validation, goal: '' } });
  assert.match(f.service.find(review.validationTaskId).goal, /S1/);
  await assert.rejects(f.service.create({ ...f.input, goal: '' }), /任务目标/);
});
