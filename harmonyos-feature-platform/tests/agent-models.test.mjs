import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { buildOpenCodeCommand } from '../lib/backends/opencode.mjs';
import { validateModels, validModel, taskModelSettings, taskModelDefaults } from '../lib/model-config.mjs';
import { platformMeta } from '../lib/meta.mjs';
import { bindResources, resourceHash } from '../lib/agent-resources.mjs';
import { getBackend } from '../lib/backends/index.mjs';
test('模型必须显式配置，CLI 不回退本机默认', () => {
  assert.throws(() => validateModels({ model: '' }), /明确/);
  const command = buildOpenCodeCommand({
    executable: 'opencode',
    task: { mode: 'review', stageId: 'quality', allowedScripts: [] },
    settings: { model: 'provider/global' },
    workspace: '/run',
    engineRoot: new URL('../engine', import.meta.url).pathname,
    prompt: 'task',
  });
  const config = JSON.parse(command.env.OPENCODE_CONFIG_CONTENT);
  assert.equal(command.args[command.args.indexOf('--model') + 1], 'provider/global');
  assert.equal(command.args[command.args.indexOf('--agent') + 1], 'harmony-review');
  assert.equal(config.model, 'provider/global');
  assert.match(config.agent['harmony-review'].prompt, /九维/);
  assert.match(command.env.OPENCODE_CONFIG, /agent-review\/opencode.json$/);
  assert.equal(config.permission.edit[command.env.OPENCODE_CONFIG.replace('/opencode.json', '') + '/**'], 'deny');
  assert.throws(() => getBackend('unknown'), /不支持/);
});
test('agent 资源只有声明文件，可独立快照绑定，不包含可执行程序', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'agent-resources-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const mode of ['review', 'development']) {
    const binding = await bindResources(mode, root);
    const checked = await resourceHash(binding.root);
    assert.equal(checked.hash, binding.hash);
    assert.ok(checked.files.every((f) => /\.(json|md|txt)$/.test(f.name)));
    const config = JSON.parse(await readFile(path.join(binding.root, 'opencode.json'), 'utf8'));
    assert.ok(Object.keys(config.agent).length >= 3);
  }
});

test('任务模型独立于旧全局设置，环境设置默认优先于内置基线', () => {
  assert.ok(validModel(taskModelDefaults.review) && validModel(taskModelDefaults.development), '内置基线是合法 provider/model');
  const value = taskModelSettings({ model: 'old/global' }, { mode: 'review', model: 'new/task' });
  assert.equal(value.model, 'new/task');
  const fromSettings = taskModelSettings(
    { modelDefaults: { review: 'prov/r-1', development: 'prov/d-1' } },
    { mode: 'development' },
  );
  assert.equal(fromSettings.model, 'prov/d-1');
  const fallback = taskModelSettings({}, { mode: 'review' });
  assert.equal(fallback.model, taskModelDefaults.review);
});

test('平台元数据模型默认取自环境设置，选项与默认值去重一致', () => {
  const meta = platformMeta();
  assert.equal(meta.models.defaults.review, taskModelDefaults.review);
  assert.equal(meta.models.defaults.development, taskModelDefaults.development);
  // 两个默认相同时选项去重为一条；不同则为两条——不假设内置基线互异。
  const expected = [...new Set([taskModelDefaults.review, taskModelDefaults.development])];
  assert.deepEqual(
    meta.models.choices.map((choice) => choice.id),
    expected,
  );
  const overridden = platformMeta({
    modelDefaults: { review: 'prov/same-1', development: 'prov/same-1' },
  });
  assert.equal(overridden.models.defaults.review, 'prov/same-1');
  assert.deepEqual(
    overridden.models.choices.map((choice) => choice.id),
    ['prov/same-1'],
    '两个默认相同且都设置时选项去重',
  );
  const withPresets = platformMeta({
    modelDefaults: { review: 'prov/r-1', development: 'prov/d-1' },
    modelChoices: [
      { id: 'prov/p-1', label: '高速版' },
      { id: 'prov/r-1', label: '与审查默认重复' },
    ],
  });
  assert.deepEqual(
    withPresets.models.choices,
    [
      { id: 'prov/r-1', label: '审查默认' },
      { id: 'prov/d-1', label: '开发默认' },
      { id: 'prov/p-1', label: '高速版' },
    ],
    '预设追加在默认之后并按 id 去重，默认标签优先',
  );
});
