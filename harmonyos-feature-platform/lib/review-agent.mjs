import { readFileSync } from 'node:fs';
import path from 'node:path';

export const reviewReferenceFiles = [
  'references/review/workflow.md',
  'references/review/quality-model.md',
  'references/review/evidence-rules.md',
  'references/review/document-types.md',
  'references/review/structure-review.md',
  'references/review/report-contract.md',
  'references/engineering-verification-rules.md',
];
export const isContinuousReview = (task, stageId) => task.mode === 'review' && ['quality', 'evidence'].includes(stageId);

export function reviewSystemInstructions(engineRoot) {
  const resolveLinks = content => content.replace(/\((references\/[^)\s]+)\)/g, (_, target) => `(${path.join(engineRoot, target)})`);
  return [
    '你负责一次完整的 document-review。以下平台自身 skill 的审查规则是本次审查依据，不依赖另行调用 skill 工具才生效。',
    '所有相对路径以本轮能力根目录为基准：' + engineRoot,
    ...reviewReferenceFiles.flatMap(file => ['【完整审查规则：' + file + '】', resolveLinks(readFileSync(path.join(engineRoot, file), 'utf8'))]),
    '【平台执行边界】',
    '质量审查与证据核验是同一次持续审查的检查点。复用已完成的阅读、覆盖记录和证据；继续未覆盖部分，定向复核疑点及新证据影响的位置，不重新全量通读。已有 finding 不限制新发现。',
    '新版预检启用平台分组时，各组独立主读、SDK 声明核验及跨组复核的落盘结果由主审整合；复用已完成阅读，不预设问题数量。分组候选都须明确处置，高风险须亲证原文；索引存在不代表已核验。子代理调度由平台控制，模型不得递归委派。',
    '新增证据取得后，必须回查相关输入文档、示例及术语并增补新发现；发现 API 名称、枚举或模板差异时核对版本和作用域，不直接根据拼写差异判错。',
    '实际审查范围以平台记录为准；范围外页面作为证据，不冒充已经完整审查。需要扩大范围时明确提出范围缺口，不静默改变评分对象。',
    '平台负责阶段顺序、报告组装、计算门禁、渲染、交付和过程文件生命周期。只在当前阶段目录写新草稿、证据或核验记录，不覆盖前序文件、不删除快照、不自行交付。当前检查点完成不代表整项审查完成。',
  ].join('\n\n');
}
