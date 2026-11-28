import { taskModelDefaults, validModel } from './model-config.mjs';
import { reject, text, optional, absolute } from './http.mjs';
export function createTaskInput({ capabilities, store }) {
  return async function taskInput(input) {
    const name = text(input.name, '任务名称', 100),
      goal = input.mode === 'development' ? optional(input.goal, '任务目标') : text(input.goal, '任务目标');
    if (!['review', 'development'].includes(input.mode)) reject('任务模式无效');
    const mode = input.mode,
      feature = optional(input.feature, '特性 ID', 120);
    // 未显式选模型时使用环境设置中的默认模型（网页端可配置），内置基线仅兜底。
    const model =
      input.model === undefined
        ? store.read().settings.modelDefaults?.[mode] || taskModelDefaults[mode]
        : input.model;
    if (!validModel(model)) reject('请选择有效的模型 provider/model');
    let selected;
    if (feature || mode === 'development') {
      selected = (await capabilities()).features.find((f) => f.id === feature);
      if (!selected) reject('特性未注册');
    }
    const common = {
      name,
      goal,
      mode,
      feature,
      model,
      scenarios: [],
      target: '',
      project: '',
      sourceType: 'none',
      source: '',
      uploadId: '',
      device: '不涉及设备',
    };
    if (mode === 'development') {
      if (selected.status !== 'ready') reject('特性尚未就绪');
      if (input.scenarioSource !== undefined && !['registered', 'custom'].includes(input.scenarioSource)) reject('场景来源无效');
      if (input.scenarioSource === 'custom') {
        common.scenarioSource = 'custom';
        common.customScenario = text(input.customScenario, '自定义场景描述', 3000);
        common.scenarios = ['CUSTOM-S001'];
        if (input.target !== 'demo') reject('自定义场景请生成独立 Demo');
      } else {
        if (
          !Array.isArray(input.scenarios) ||
          !input.scenarios.length ||
          input.scenarios.some((id) => !selected.scenarios.some((s) => s.id === id))
        )
          reject('请选择有效的注册场景');
        common.scenarios = [...new Set(input.scenarios)];
      }
      if (!common.goal) {
        common.goal = common.scenarioSource === 'custom'
          ? common.customScenario
          : '验证以下场景的操作与预期效果：' + common.scenarios.map((id) => {
            const scenario = selected.scenarios.find((s) => s.id === id);
            return scenario.name || id;
          }).join('；');
      }
      if (!['demo', 'existing'].includes(input.target)) reject('工程方式无效');
      common.target = input.target;
      common.project = input.target === 'existing' ? text(input.project, '工程路径') : '';
      if (common.project && !absolute(common.project)) reject('工程路径必须为绝对路径');
      common.device = optional(input.device, '验证环境', 100) || '稍后选择设备';
    } else {
      const type = input.sourceType || 'none';
      if (!['none', 'url', 'path', 'upload'].includes(type)) reject('资料类型无效');
      const source = type === 'none' || type === 'upload' ? '' : optional(input.source, '资料位置');
      if (type === 'upload' && !input.uploadId) reject('请选择并上传补充文档');
      if (type === 'url' && source) {
        let url;
        try {
          url = new URL(source);
        } catch {
          reject('官网链接无效');
        }
        if (url.protocol !== 'https:' || url.hostname !== 'developer.huawei.com' || url.username || url.password)
          reject('请输入华为开发者官网 HTTPS 链接');
      }
      if (type === 'path' && source && !absolute(source)) reject('资料路径必须为绝对路径');
      common.sourceType = source ? type : 'none';
      common.source = source;
      if (type === 'upload' && input.uploadId) {
        const uploaded = store.read().uploads.find((u) => u.id === input.uploadId);
        if (!uploaded) reject('上传资料不存在');
        common.sourceType = 'upload';
        common.uploadId = uploaded.id;
        common.source = uploaded.name;
      }
      const documents = selected?.reviewDocuments || [];
      const scope = input.reviewScope || (documents.length ? 'feature' : 'provided');
      if (!['feature', 'provided'].includes(scope)) reject('审查范围无效');
      common.reviewScope = scope;
      if (scope === 'feature') {
        if (selected?.status !== 'ready' || !documents.length) reject('特性尚未配置可审查文档');
        // 审查范围由已注册文档确定，客户端不能缩减特性文档清单。
        common.reviewDocuments = documents.map(item => item.id);
      }
    }
    return common;
  };
}
