import { reviewReferenceFiles, reviewSystemInstructions } from './review-agent.mjs';
import { access, stat, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { availableModels } from './model-probe.mjs';
import { validateModels, taskModelSettings } from './model-config.mjs';
import { loadCapabilities } from './capabilities.mjs';
import { devecoEnvironment } from './deveco-environment.mjs';
import { inspectVerificationEnvironment } from '../engine/scripts/inspect-verification-environment.mjs';
import {checkReviewInputSize} from './review-input.mjs';
const within = (root, file) => {
  const r = path.relative(root, file);
  return r === '' || (r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r));
};
async function executable(name) {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    for (const suffix of process.platform === 'win32' ? ['.exe', '.cmd', ''] : ['']) {
      const file = path.join(dir, name + suffix);
      try {
        await access(file, constants.X_OK);
        return file;
      } catch {}
    }
  }
  return '';
}
async function writableAncestor(directory) {
  let current = path.resolve(directory);
  for (;;) {
    try {
      const s = await stat(current);
      if (!s.isDirectory()) throw new Error('路径不是目录');
      await access(current, constants.W_OK);
      return;
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      const parent = path.dirname(current);
      if (parent === current) throw e;
      current = parent;
    }
  }
}
export async function checkRuntime({ task, settings, engineRoot, dataRoot, resolveExecutable, uploads = [] }) {
  const checks = [];
  const add = (name, status, message) => checks.push({ name, status, message });
  // resolved 返回本次已解析的结果，供任务启动复用，避免重复定位 CLI 与读取能力注册表。
  const resolved = { executable: null, capabilities: null };
  const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
  add('Node.js', nodeMajor > 20 || (nodeMajor === 20 && nodeMinor >= 6) ? 'ok' : 'error', process.version + '（需要 >=20.6）');
  try {
    resolved.executable = await resolveExecutable();
    add('OpenCode CLI', 'ok', resolved.executable);
  } catch (e) {
    add('OpenCode CLI', 'error', e.message);
  }
  if (settings.backend !== 'OpenCode') add('执行后端', 'error', '当前仅支持 OpenCode');
  try {
    for (const file of [
      'SKILL.md',
      'capabilities/registry.json',
      'scripts/prepare-review.mjs',
      'scripts/validate-report.mjs',
      'scripts/validate-development-report.mjs',
    ])
      await access(path.join(engineRoot, file), constants.R_OK);
    if (task?.mode === 'development')
      for (const file of [
        'freeze-snapshot.mjs',
        'derive-criteria.mjs',
        'verify-development.mjs',
        'validate-implementation.mjs',
      ])
        await access(path.join(engineRoot, 'scripts', file), constants.R_OK);
    if (task?.mode === 'review') {
      for (const file of reviewReferenceFiles) await access(path.join(engineRoot, file), constants.R_OK);
      reviewSystemInstructions(engineRoot);
    }
    if (task?.mode === 'review' && task.reviewScope === 'feature')
      await access(path.join(engineRoot, 'scripts', 'snapshot-review-feature.mjs'), constants.R_OK);
    const caps = await loadCapabilities(engineRoot);
    resolved.capabilities = caps;
    if (task?.feature) {
      const feature = caps.features.find((f) => f.id === task.feature);
      if (
        !feature ||
        (task.mode === 'development' &&
          (feature.status !== 'ready' || (task.scenarioSource !== 'custom' && task.scenarios.some((id) => !feature.scenarios.some((s) => s.id === id)))))
      )
        throw new Error('特性或场景已变更，请重新配置任务');
    }
    add('能力工程', 'ok', '注册表与执行脚本可读取');
  } catch (e) {
    add('能力工程', 'error', e.message);
  }
  try {
    await writableAncestor(dataRoot);
    await writableAncestor(settings.output || path.join(path.dirname(dataRoot), 'outputs'));
    add('数据与交付目录', 'ok', '目录可写');
  } catch (e) {
    add('数据与交付目录', 'error', e.message);
  }
  if (task?.sourceType === 'path')
    try {
      await checkReviewInputSize(task.source);
      add('补充资料', 'ok', '本地资料可读取');
    } catch (e) {
      add('补充资料', 'error', e.message);
    }
  if (task?.sourceType === 'upload')
    try {
      if (!uploads.some((u) => u.id === task.uploadId)) throw new Error('上传资料记录不存在');
      await checkReviewInputSize(path.join(dataRoot, 'uploads', task.uploadId));
      add('上传资料', 'ok', '上传文档可读取');
    } catch (e) {
      add('上传资料', 'error', e.message);
    }
  if (task?.target === 'existing')
    try {
      const project = await realpath(task.project),
        engine = await realpath(engineRoot),
        data = await realpath(dataRoot);
      if (
        !(await stat(project)).isDirectory() ||
        [engine, data].some((root) => within(root, project) || within(project, root))
      )
        throw new Error('业务工程与平台目录重叠或路径无效');
      await access(project, constants.R_OK | constants.W_OK);
      add('业务工程', 'ok', '工程存在且可读写');
    } catch (e) {
      add('业务工程', 'error', e.message);
    }
  if (!task || task.mode === 'development') {
    const env = devecoEnvironment(settings);
    if (env.DEVECO_SDK_HOME) {
      const inspection = await inspectVerificationEnvironment({sdk: env.DEVECO_SDK_HOME, env});
      if (inspection.ok && inspection.binding) resolved.buildEnvironment = inspection.binding;
      add('构建子进程环境', inspection.ok ? 'ok' : 'error', inspection.ok
        ? JSON.stringify({...inspection.effective, ...inspection.tools, buildVerified: false}) : inspection.error);
    }
    if (settings.sdk)
      try {
        if (!(await stat(settings.sdk)).isDirectory()) throw new Error('SDK 路径不是目录');
        add('DevEco SDK', 'ok', settings.sdk);
      } catch (e) {
        add('DevEco SDK', 'error', e.message);
      }
    else add('DevEco SDK', 'warning', '未设置路径，构建阶段将检查工程或本机工具链配置');
    if (resolved.buildEnvironment) {
      const tools = resolved.buildEnvironment.tools;
      add('ohpm', 'ok', tools.ohpm);
      add('hvigorw', 'ok', tools.hvigor);
      add('hdc', 'warning', '设备验证阶段从已绑定 SDK 解析 HDC');
    } else for (const name of ['ohpm', 'hvigorw', 'hdc']) {
      const found = await executable(name);
      add(name, found ? 'ok' : 'warning', found || 'PATH 中未找到；可使用工程内或 DevEco Studio 工具链');
    }
    add('设备与签名', 'warning', '设备连接、签名有效性在验证阶段检查；不会提前启动设备或读取密钥');
  }
  const models =
    task?.executionConfig && (['paused', 'waiting'].includes(task.status) || (task.mode === 'review' && ['failed', 'interrupted'].includes(task.status)))
      ? { ...settings, ...task.executionConfig }
      : taskModelSettings(settings, task);
  try {
    validateModels(models);
    add('执行模型', 'ok', models.model);
    if (resolved.executable) {
      try {
        const available = await availableModels(resolved.executable);
        if (available.size) add('本机模型清单', available.has(models.model) ? 'ok' : 'warning', available.has(models.model) ? '模型已列出；不代表认证有效' : '本机未列出模型：' + models.model + '；可用性由实际调用确认');
        else add('本机模型清单', 'warning', 'CLI 未返回模型清单');
      } catch { add('本机模型清单', 'warning', '无法读取模型清单，请运行 opencode models 核对'); }
    }
  } catch (error) {
    add('执行模型', 'error', error.message);
  }
  add(
    '模型认证',
    'warning',
    models.model
      ? '模型：' + models.model + '；认证有效性在首次调用时确认'
      : '必须在网页配置 provider/model；认证由本机 OpenCode 管理',
  );
  return { ok: !checks.some((c) => c.status === 'error'), checkedAt: new Date().toISOString(), checks, resolved };
}
