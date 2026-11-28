import { definitions } from './workflow.mjs';
import { defaults } from './store.mjs';
import { taskModelDefaults } from './model-config.mjs';
import {MAX_DOCUMENT_BYTES, DOCUMENT_SIZE_LABEL} from '../engine/scripts/lib/document-limits.mjs';

// 平台统一元数据：阶段目录、设置默认值与可选项、任务模型选项的唯一权威来源。
// 模型默认值实时取自环境设置（网页端可配置），未配置时回退内置基线；
// 前端（dist/）通过 GET /api/meta 读取展示，不在本地维护默认值与阶段名称。
export const BACKEND_OPTIONS = ['OpenCode'];
export const CONCURRENCY_OPTIONS = ['1', '2', '3'];
// 交付产物类型的中文名：前端徽章与下载文件名共用同一词表。
export const ARTIFACT_TYPE_LABELS = {
  review: '审查报告',
  development: '开发验证报告',
  device: '设备效果报告',
  交付包: '交付包',
};
export function platformMeta(settings = {}, catalog = { ids: [] }) {
  const modelDefaults = {
    review: settings.modelDefaults?.review || taskModelDefaults.review,
    development: settings.modelDefaults?.development || taskModelDefaults.development,
  };
  // 选项 = 审查默认 → 开发默认 → 设置中的模型预设，整体按 id 去重（先出现者标签优先）。
  const choices = [];
  const pushChoice = (id, label) => {
    if (!choices.some((item) => item.id === id)) choices.push({ id, label });
  };
  pushChoice(modelDefaults.review, '审查默认');
  pushChoice(modelDefaults.development, '开发默认');
  for (const choice of settings.modelChoices || []) pushChoice(choice.id, choice.label);
  for (const id of catalog.ids) pushChoice(id, 'OpenCode');
  return {
    documentUpload:{maxBytes:MAX_DOCUMENT_BYTES, sizeLabel:DOCUMENT_SIZE_LABEL},
    stages: Object.fromEntries(
      Object.entries(definitions).map(([mode, stageDefinitions]) => [
        mode,
        stageDefinitions.map(([id, name]) => ({ id, name })),
      ]),
    ),
    settingsDefaults: structuredClone(defaults),
    settingsOptions: { backend: [...BACKEND_OPTIONS], concurrency: [...CONCURRENCY_OPTIONS] },
    artifactTypes: { ...ARTIFACT_TYPE_LABELS },
    models: { choices, defaults: modelDefaults, catalog },
  };
}
