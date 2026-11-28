import {DIMENSIONS, deriveIntegrationGate} from '../validate-report.mjs';

const collections = new Set(['dimensions', 'findings', 'evidence', 'pendingVerifications', 'crossChecks', 'preflightChecks', 'documentReviews', 'groupDispositions', 'crossGroupChecks', 'sdkChecks', 'sdkResolutions']);
const unsafe = value => value && typeof value === 'object' && Object.keys(value).some(key => ['__proto__', 'constructor', 'prototype'].includes(key));
export const supportsPreflightBatchRecords = true;

// Keep grouped exclusions intact until semantic validation. Expanding them here
// would bypass the same-type/same-rule/low-risk restrictions in the checker.
export function reviewRecordKey(collection, item) {
  if (!item || typeof item !== 'object' || Array.isArray(item) || unsafe(item)) return null;
  if (collection === 'preflightChecks' && item.ids !== undefined) {
    if (item.id !== undefined || !Array.isArray(item.ids) || item.ids.length < 2 ||
        item.ids.some(id => typeof id !== 'string' || !id.trim()) || new Set(item.ids).size !== item.ids.length) return null;
    return 'ids:' + JSON.stringify([...item.ids].sort());
  }
  return typeof item.id === 'string' && item.id.trim() ? 'id:' + item.id : null;
}

// A platform-owned journal replaces model-authored manifests and array replacement bookkeeping.
export function assembleReviewRecords(content, base = {}) {
  if (Buffer.byteLength(content) > 32 * 1024 * 1024) throw new Error('审查记录超过 32 MiB');
  const report = structuredClone(base);
  for (const [index, raw] of content.replace(/^\uFEFF/, '').split(/\r?\n/).entries()) {
    if (!raw.trim()) continue;
    if (Buffer.byteLength(raw) > 64 * 1024) throw new Error(`审查记录第 ${index + 1} 行超过 64 KiB`);
    let record;
    try { record = JSON.parse(raw); } catch { throw new Error(`审查记录第 ${index + 1} 行不是有效 JSON；修复该行并保留其余记录。仅已校验的 previousAttempt.path 会被继承；无该基线时须重交完整文件`); }
    if (!record || typeof record !== 'object' || Array.isArray(record) || unsafe(record)) throw new Error(`审查记录第 ${index + 1} 行无效`);
    if (record.kind === 'metadata') {
      if (!record.value || typeof record.value !== 'object' || Array.isArray(record.value) || unsafe(record.value) ||
          Object.keys(record.value).some(key => collections.has(key))) throw new Error('metadata 不得包含集合或特殊字段');
      Object.assign(report, record.value);
      continue;
    }
    const remove = record.kind === 'remove';
    const collection = remove ? record.collection : record.kind;
    if (!collections.has(collection)) throw new Error(`审查记录第 ${index + 1} 行 kind/collection 无效`);
    if (report[collection] !== undefined && !Array.isArray(report[collection])) throw new Error(`${collection} 必须为数组`);
    const items = report[collection] ||= [];
    const item = remove ? (record.ids === undefined ? {id: record.id} : {id: record.id, ids: record.ids}) : record.value;
    const key = reviewRecordKey(collection, item);
    if (!key) throw new Error(`审查记录第 ${index + 1} 行 ${collection} 缺少有效对象和 id${collection === 'preflightChecks' ? '；批量排除可用至少两个互异 ids，不能同时提供 id' : ''}`);
    const position = items.findIndex(existing => reviewRecordKey(collection, existing) === key);
    if (remove) { if (position >= 0) items.splice(position, 1); }
    else if (position >= 0) items[position] = item;
    else items.push(item);
  }
  return report;
}

export function normalizeReviewReport(input, preflight) {
  if (preflight?.reviewSubmissionVersion !== '1.0') return input;
  const report = structuredClone(input);
  report.reviewVersion = '1.1';
  report.mode = 'document-review';
  report.input = structuredClone(preflight.input);
  report.sourceIntegrity = structuredClone(preflight.sourceIntegrity);
  for (const key of ['findings', 'evidence', 'pendingVerifications']) if (report[key] === undefined) report[key] = [];
  if (Array.isArray(report.dimensions)) {
    const ids = report.dimensions.map(item => item?.id);
    if (new Set(ids).size !== ids.length || ids.some(id => !DIMENSIONS.some(([known]) => known === id)))
      throw new Error('dimensions 含重复或未知维度；平台只补固定名称和权重，不推断评分');
    const byId = new Map(report.dimensions.map(item => [item.id, item]));
    report.dimensions = DIMENSIONS.filter(([id]) => byId.has(id)).map(([id, name, weight]) => ({...byId.get(id), id, name, weight}));
  }
  report.verdict = {...report.verdict};
  const scored = report.dimensions?.length === DIMENSIONS.length && report.dimensions.every(item => typeof item.score === 'number' && Number.isFinite(item.score));
  report.verdict.score = scored ? Math.round(report.dimensions.reduce((sum, item) => sum + item.score * item.weight, 0) / 100) : null;
  report.integrationGate = deriveIntegrationGate(report);
  report.verdict.label = {blocked: '不合格', insufficient_evidence: '证据不足', pass_with_warnings: '基本合格但需修改', pass: report.findings?.length ? '合格但有提示' : '合格'}[report.integrationGate];
  return report;
}
