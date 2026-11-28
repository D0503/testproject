import {taskDemos} from './demo-projects.mjs';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
};
// 默认完整校验，设备报告在 render=true 时渲染。平台交付已接收报告时关闭渲染和契约复验；
// 检查点保护原内容，交付仍检查路径、归属、场景覆盖与输出文件。
export async function validateOutputs({ result, task, engineRoot, delivery, render = true, validateContract = true }) {
  if (
    !['completed', 'waiting', 'failed'].includes(result.status) ||
    typeof result.summary !== 'string' ||
    !result.summary.trim()
  )
    throw new Error('执行结果结构无效');
  if (
    result.status === 'waiting' &&
    (!Array.isArray(result.questions) ||
      !result.questions.length ||
      result.questions.some((q) => typeof q !== 'string' || !q.trim()))
  )
    throw new Error('等待状态缺少具体问题');
  if (!Array.isArray(result.reports)) throw new Error('执行结果 reports 必须为数组');
  const artifacts = [];
  const development = [];
  const observedFeatures = [];
  for (const report of result.reports) {
    if (
      !['review', 'development', 'device'].includes(report.type) ||
      typeof report.path !== 'string' ||
      path.extname(report.path) !== '.json'
    )
      throw new Error('报告类型或路径无效');
    if (
      (task.mode === 'review' && report.type !== 'review') ||
      (task.mode === 'development' && report.type === 'review')
    )
      throw new Error('报告类型与任务模式不匹配');
    const root = await realpath(delivery),
      file = await realpath(report.path);
    if (!inside(root, file)) throw new Error('报告不在本轮交付目录');
    const data = JSON.parse(await readFile(file, 'utf8'));
    const script =
      report.type === 'review'
        ? 'validate-report.mjs'
        : report.type === 'development'
          ? 'validate-development-report.mjs'
          : 'render-device-report.mjs';
    if (report.type === 'device') {
      if (data.schemaVersion !== '1.0' || !Array.isArray(data.demos)) throw new Error('设备报告集合结构无效');
      if (render) {
        const module = await import(pathToFileURL(path.join(engineRoot, 'scripts', script)).href);
        await module.renderFeatureDeviceReport(data.demos, file.slice(0, -5) + '.md');
      }
    } else if (validateContract) {
      const module = await import(pathToFileURL(path.join(engineRoot, 'scripts', script)).href);
      const checked =
        report.type === 'review' ? module.validateReport(data) : module.validateDevelopmentReport(data);
      if (!checked.valid) throw new Error('报告契约校验失败：' + checked.errors.slice(0, 8).join('；'));
    }
    if (report.type === 'device') observedFeatures.push(data.featureId);
    if (report.type === 'review') observedFeatures.push(path.basename(path.dirname(file)));
    if (report.type === 'development') development.push(...(data.reports || [data]));
    for (const candidate of [file, file.slice(0, -5) + '.md']) {
      const info = await stat(candidate).catch(() => {
        throw new Error('报告或其 Markdown 渲染缺失（应在产出阶段渲染一次）：' + path.basename(candidate));
      });
      if (info.size === 0) throw new Error('报告文件为空');
      artifacts.push({
        id: randomUUID(),
        name: path.basename(candidate),
        path: candidate,
        type: report.type,
        format: path.extname(candidate).slice(1),
      });
    }
  }
  if (result.status === 'completed') {
    const required = task.mode === 'review' ? 'review' : 'development';
    if (!result.reports.some((r) => r.type === required)) throw new Error('任务结束但缺少校验通过的报告');
    if (!result.featureId) throw new Error('报告缺少特性归属');
    const { loadCapabilities } = await import('./capabilities.mjs');
    if (!(await loadCapabilities(engineRoot)).features.some((f) => f.id === result.featureId))
      throw new Error('报告特性未注册');
    if (observedFeatures.some((id) => id !== result.featureId)) throw new Error('报告归属与执行结果不一致');
    if (task.mode === 'development' && task.target === 'demo' && result.project) {
      const demo = await realpath(result.project);
      if (!inside(await realpath(delivery), demo)) throw new Error('Demo 不在本轮交付目录');
    }
    if (task.feature && task.feature !== result.featureId) throw new Error('结果特性与任务不一致');
    if (task.mode === 'development')
      for (const id of task.scenarios) {
        const entries = development.filter(
          (r) => r.capabilityPackage?.scenarioId === id && r.capabilityPackage?.featureId === task.feature,
        );
        if (!entries.length) throw new Error('开发报告未覆盖场景 ' + id);
        const expected = taskDemos(task).find(demo => demo.scenarioIds.includes(id));
        for (const entry of entries) {
          if (expected && await realpath(entry.input.project) !== await realpath(expected.project)) throw new Error('报告工程与场景所属 Demo 不匹配：' + id);
          if (task.target === 'demo' && !inside(await realpath(delivery), await realpath(entry.input.project)))
            throw new Error('Demo 报告引用了交付目录外的工程');
          if (task.target === 'existing' && (await realpath(entry.input.project)) !== (await realpath(task.project)))
            throw new Error('报告工程不匹配');
        }
      }
  }
  return artifacts;
}
