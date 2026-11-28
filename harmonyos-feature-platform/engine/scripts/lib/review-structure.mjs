// 三类结构检查；旧十类定义仅用于历史摘要兼容。
export const LEGACY_STRUCTURE_CHECKS = [['content_roles', '章节与内容职责'], ['cross_document_consistency', '跨文档矛盾'], ['integration_closure', '接入闭环'], ['concept_order', '概念引入顺序'], ['discoverability', '主流程可发现性'], ['conditional_branches', '条件分支完整性'], ['representation_consistency', '图文表代码一致性'], ['example_claim_match', '示例与声明匹配'], ['entry_completeness', '文档集入口完整性'], ['change_propagation', '变更传播完整性']];
export const STRUCTURE_CHECKS = [['content_roles', '章节职责一致性'], ['heading_naming', '标题命名一致性'], ['information_summary', '内容汇总完整性']];

export function validateStructureReview(report) {
  const summary = report.structureReview;
  if (summary === undefined) return []; // 兼容旧报告和原绑定快照。
  const errors = [];
  const text = value => typeof value === 'string' && value.trim().length > 0;
  if (!summary || !['1.0', '1.1'].includes(summary.version) || !text(summary.scope) || !Array.isArray(summary.checks))
    return ['structureReview 必须包含 version:1.0或1.1、非空 scope 和 checks 数组'];
  const expected = new Set((summary.version === '1.0' ? LEGACY_STRUCTURE_CHECKS : STRUCTURE_CHECKS).map(([id]) => id)), seen = new Set();
  for (const item of summary.checks) {
    if (!item || !expected.has(item.id) || seen.has(item.id)) {
      errors.push('structureReview.checks 存在无效或重复 ID'); continue;
    }
    seen.add(item.id);
    if (!['checked', 'not_applicable', 'limited'].includes(item.status) || !text(item.note))
      errors.push(`structureReview.${item.id} 需要合法状态及非空 note`);
    for (const [key, collection] of [['findingRefs', report.findings], ['pendingRefs', report.pendingVerifications]]) {
      const ids = new Set((Array.isArray(collection) ? collection : []).map(item => item?.id));
      if (item[key] !== undefined && (!Array.isArray(item[key]) || item[key].some(id => !ids.has(id))))
        errors.push(`structureReview.${item.id}.${key} 引用无效`);
    }
  }
  for (const id of expected) if (!seen.has(id)) errors.push(`structureReview.checks 缺少 ${id}`);
  return errors;
}
