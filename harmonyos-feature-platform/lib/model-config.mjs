export const validModel = (value) =>
  typeof value === 'string' && /^[A-Za-z0-9._-]+\/[^\s\x00-\x1f]+$/.test(value) && value.length <= 200;
export function validateModels(settings) {
  if (!validModel(settings.model))
    throw Object.assign(new Error('请配置明确的 OpenCode 模型 provider/model，不能使用本机默认模型'), { status: 400 });
}

// 默认值与本机 OpenCode 已认证的 provider/model 对齐（opencode models 可查）；
// 换认证或迁移机器时同步更新此处，/api/meta 与创建表单会自动跟随。
export const taskModelDefaults = {
  review: 'kimi-code-plan-global/k3',
  development: 'kimi-code-plan-global/k3',
};
// 兜底链：任务已选模型 → 本轮绑定模型 → 环境设置默认 → 内置基线。
export function taskModelSettings(settings, task) {
  const mode = task?.mode || 'review';
  return {
    ...settings,
    model: task?.model || task?.executionConfig?.model || settings.modelDefaults?.[mode] || taskModelDefaults[mode],
  };
}
