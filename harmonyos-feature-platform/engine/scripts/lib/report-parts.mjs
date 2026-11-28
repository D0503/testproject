// References are resolved by the caller's scoped reader, never by trusting manifest paths.
export function readDirectReport(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report) ||
      Object.keys(report).some(key => ['__proto__','constructor','prototype'].includes(key)))
    throw new Error('直接提交的报告必须是 JSON 对象');
  if (Buffer.byteLength(JSON.stringify(report)) > 64 * 1024)
    throw new Error('直接报告超过 64KB，请改用分片提交');
  return structuredClone(report);
}

export async function assembleReport(manifest, readJSON, base = {}) {
  if (!manifest || !Array.isArray(manifest.parts) || manifest.parts.length > 500)
    throw new Error('报告分片清单无效');
  const report = { dimensions: [], findings: [], evidence: [], pendingVerifications: [], ...structuredClone(base) };
  const allowed = new Set(['metadata', 'dimensions', 'findings', 'evidence', 'pendingVerifications', 'crossChecks', 'preflightChecks', 'groupDispositions']);
  const seen = new Set();
  if (manifest.replace !== undefined) {
    if (!Array.isArray(manifest.replace) || manifest.replace.some(k => !allowed.has(k) || k === 'metadata')) throw new Error('报告替换集合无效');
    for (const key of manifest.replace) report[key] = [];
  }
  for (const part of manifest.parts) {
    if (!allowed.has(part?.kind) || typeof part.path !== 'string' || seen.has(part.path))
      throw new Error('报告分片类型、路径无效或重复');
    seen.add(part.path);
    const value = await readJSON(part.path);
    if (Buffer.byteLength(JSON.stringify(value)) > 64 * 1024) throw new Error('单个报告分片超过 64KB，请继续拆分');
    if (part.kind === 'metadata') {
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => ['dimensions', 'findings', 'evidence', 'pendingVerifications', 'crossChecks', 'preflightChecks', 'groupDispositions', '__proto__', 'constructor', 'prototype'].includes(k)))
        throw new Error('报告 metadata 不得包含集合或特殊字段');
      Object.assign(report, value);
    } else {
      if (!Array.isArray(value) || value.length > 20) throw new Error('每个报告分片必须是最多 20 项的数组');
      const items = report[part.kind] ||= [];
      for (const item of value) {
        const index = item?.id ? items.findIndex(existing => existing.id === item.id) : -1;
        if (index >= 0) items[index] = item;
        else items.push(item);
      }
    }
  }
  return report;
}

// 原文句末“。”可能在合并原子主张时变成“，且…”。只缩短引文的句末标点，
// 不重写主张、证据或结论；匹配不到同来源证据时交由严格校验处理。
export function alignInternalConflictQuotes(report) {
  const changes = [];
  const normalize = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  const evidence = new Map((Array.isArray(report.evidence) ? report.evidence : []).filter(e => e && typeof e === 'object').map(e => [e.id, e]));
  for (const finding of Array.isArray(report.findings) ? report.findings : []) {
    if (finding?.status !== 'confirmed' || finding.claimScope !== 'internal_consistency') continue;
    const quote = finding.location?.quote;
    if (typeof quote !== 'string' || !quote.trim().endsWith('。')) continue;
    const sides = [finding.internalConflict?.left, finding.internalConflict?.right];
    if (sides.some(side => normalize(side?.statement).includes(normalize(quote)))) continue;
    const shortened = quote.trim().slice(0, -1);
    if (!normalize(shortened)) continue;
    const matches = sides.some(side => {
      const source = evidence.get(side?.evidenceRef);
      return source && ['target', 'internal'].includes(source.type) &&
        typeof finding.location.source === 'string' && source.source === finding.location.source &&
        finding.evidenceRefs?.includes(side.evidenceRef) &&
        normalize(side.statement) === normalize(source.claim) &&
        normalize(side.statement).includes(normalize(shortened));
    });
    if (!matches) continue;
    finding.location.quote = shortened;
    changes.push({ findingId: finding.id, field: 'location.quote', before: quote, after: shortened, reason: '移除句末句号以锚定同来源证据主张，未改变引文内容' });
  }
  return changes;
}
