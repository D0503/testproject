import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createTaskInput } from '../lib/task-input.mjs';
import { loadCapability, withCustomScenario } from '../engine/scripts/lib/capability-tools.mjs';
import { validateStage, checkCheckpoint } from '../lib/workflow.mjs';
const engineRoot = path.resolve('engine');

test('自定义场景保存不要求注册场景，拒绝空描述和现有工程', async () => {
  const input = createTaskInput({
    store: { read: () => ({ settings: {} }) },
    capabilities: async () => ({ features: [{ id: 'demo', status: 'ready', scenarios: [] }] }),
  });
  const request = { name: '倒计时', goal: '运行验证', mode: 'development', model: 'p/model', feature: 'demo', scenarioSource: 'custom', customScenario: ' 点击启动倒计时 ', target: 'demo' };
  const task = await input(request);
  assert.equal(task.customScenario, '点击启动倒计时');
  const automatic = await input({ ...request, goal: '' });
  assert.equal(automatic.goal, automatic.customScenario);
  assert.equal((await input({ ...request, goal: undefined })).goal, automatic.customScenario);
  await assert.rejects(input({ ...request, goal: '超'.repeat(3001) }), /任务目标/);
  assert.deepEqual(task.scenarios, ['CUSTOM-S001']);
  await assert.rejects(input({ ...request, customScenario: ' ' }), /自定义场景描述/);
  await assert.rejects(input({ ...request, target: 'existing' }), /独立 Demo/);
  await assert.rejects(input({ ...request, scenarioSource: 'registered', scenarios: ['CUSTOM-S001'] }), /注册场景/);
});

test('任务场景经校验固化，子进程加载同一场景，恢复检查可发现篡改', async (t) => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), 'custom-scenario-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  await mkdir(path.join(workspace, 'work'));
  const capability = await loadCapability(engineRoot, 'float-view');
  const scenario = structuredClone(capability.scenariosData.scenarios.find(s => s.demoValidation));
  scenario.id = 'CUSTOM-S001';
  scenario.criteriaSpec.conflictProbes = [];
  const document = { featureId: 'float-view', scenario };
  assert.throws(() => withCustomScenario(capability.scenariosData, { ...document, featureId: 'other' }), /特性/);
  assert.throws(() => withCustomScenario(capability.scenariosData, { ...document, scenario: { ...scenario, sources: ['unknown'] } }), /未登记入口/);
  const customScenarioPath = path.join(workspace, 'draft.json');
  await writeFile(customScenarioPath, JSON.stringify(document));
  const result = await validateStage({
    task: { feature: 'float-view', scenarios: ['CUSTOM-S001'], scenarioSource: 'custom', customScenario: '用户原始描述' },
    stage: { id: 'resolve' }, data: { featureId: 'float-view', scenarioIds: ['CUSTOM-S001'], customScenarioPath },
    previous: {}, engineRoot, workspace, delivery: workspace,
  });
  await checkCheckpoint(result);
  const frozen = JSON.parse(await readFile(result.data.customScenarioPath, 'utf8'));
  assert.equal(frozen.originalDescription, '用户原始描述');
  const loader = new URL('../engine/scripts/lib/capability-tools.mjs', import.meta.url).href;
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `import {loadCapability} from ${JSON.stringify(loader)}; const c = await loadCapability(${JSON.stringify(engineRoot)}, 'float-view'); console.log(c.scenariosData.scenarios.at(-1).id);`], {
    cwd: workspace, env: { ...process.env, HARMONY_CUSTOM_SCENARIO: result.data.customScenarioPath },
  });
  assert.equal(stdout.trim(), 'CUSTOM-S001');
  assert.equal(capability.scenariosData.scenarios.some(s => s.id === 'CUSTOM-S001'), false);
  await writeFile(result.data.customScenarioPath, '{}');
  await assert.rejects(checkCheckpoint(result), /产物已变化/);
});
