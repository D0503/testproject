export const screeningPolicy = 'strong-relevance-v2';
export const screeningCategories = ['core', 'dependency', 'generic', 'unrelated', 'navigation', 'uncertain'];

// Coverage, categories and reasons are mandatory. Summary length is a display
// limit: preserve the raw model artifact, but do not discard valid decisions.
export function normalizeScreeningResult(result, documents) {
  const expected = new Set(documents.map(d => d.id));
  if (!Array.isArray(result?.decisions)) throw new Error(`筛选缺少 decisions，要求覆盖 ${expected.size} 个分片，请完整读取输入`);
  const seen = new Set(), warnings = [];
  const decisions = result.decisions.map(item => {
    if (!item || typeof item !== 'object' || !expected.has(item.id) || seen.has(item.id)) throw new Error('筛选结果包含未知或重复分片ID');
    if (!screeningCategories.includes(item.category) || typeof item.reason !== 'string' || !item.reason.trim() || item.reason.length > 1000 ||
      (item.summary != null && typeof item.summary !== 'string')) throw new Error('筛选结论类别、理由或摘要无效：' + item.id);
    seen.add(item.id);
    if (item.summary?.length > 1000) warnings.push(`分片 ${item.id} 的展示摘要已截短，原始输出与正文快照保留。`);
    return { ...item, ...(item.summary != null ? { summary: item.summary.slice(0, 1000) } : {}) };
  });
  const missing = [...expected].filter(id => !seen.has(id));
  if (missing.length) throw new Error(`筛选结果缺少完整有效分片结论：应有 ${expected.size} 个，实际 ${seen.size} 个，遗漏 ${missing.join('、')}；请完整分页读取 context.json 后重试`);
  return { ...result, decisions, screeningWarnings: warnings };
}
