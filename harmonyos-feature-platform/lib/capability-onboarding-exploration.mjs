export const explorationLimits = Object.freeze({ batchSize: 10, candidateBatchSize: 80, maxRounds: 20, maxPlans: 30, durationMs: 30 * 60 * 1000 });

export function validateExplorationPlan(result, candidates, maxSelected) {
  const ids = new Set(candidates.map(d => d.id)), seen = new Set();
  const reason = value => typeof value === 'string' && value.trim() && value.length <= 1000;
  if (!result || typeof result.stop !== 'boolean' || !reason(result.reason) ||
    !Array.isArray(result.gaps) || result.gaps.length > 20 || !result.gaps.every(reason) ||
    !Array.isArray(result.selected) || result.selected.length > maxSelected || !Array.isArray(result.excluded) ||
    (result.stop && result.selected.length) || (!result.stop && !result.selected.length)) throw new Error('探索计划缺少有效停止原因、缺口或下一批选择');
  for (const item of [...result.selected, ...result.excluded]) {
    if (!item || !ids.has(item.id) || seen.has(item.id) || !reason(item.reason)) throw new Error('探索计划包含未知、重复文档或无效理由');
    seen.add(item.id);
  }
  if (result.excluded.some(d => !['generic', 'unrelated', 'navigation'].includes(d.category))) throw new Error('仅可排除明确通用资料、无关特性或导航页');
  return result;
}

export const explorationStopLabels = {
  converged: '模型已收敛', exhausted: '当前链接已探索完毕', uncertain: '仍有待判断或读取失败项',
  budget: '已达到本次读取上限', depth: '已达到链接深度上限', rounds: '已达到探索轮数上限',
  time: '已达到本次探索时限', model_error: '模型规划未完成', filter_error: '正文筛选未完成', single: '单篇读取已完成',
};
