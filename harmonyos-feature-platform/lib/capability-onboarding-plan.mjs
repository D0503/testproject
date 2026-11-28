import { isDeepStrictEqual } from 'node:util';
import { sha256, onboardingUrl } from './capability-onboarding-docs.mjs';

export const reviewRoles = ['guide', 'practice', 'ux', 'api'];
export const defaultDiscovery = { pageBudget: 60, maxDepth: 3 };
export function discoveryOptions(input = {}, previous = defaultDiscovery) {
  const result = { ...previous };
  for (const [key, max] of [['pageBudget', 500], ['maxDepth', 20]]) {
    if (input[key] == null) continue;
    const value = Number(input[key]);
    if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`${key} 必须为1到${max}的整数`);
    result[key] = value;
  }
  return result;
}
export const documentId = url => 'doc-' + sha256(url).slice(0, 20);
export const scopeFingerprint = job => sha256(JSON.stringify({ scope: job.scope, featureName: job.requestedFeatureName, replies: job.replies, model: job.model,
  target: job.targetFeatureId, baseline: job.generationBaseHash, documents: job.documents.filter(d => d.included).map(d => [d.url, d.sha256, d.role]) }));

export { documentBatches } from './capability-onboarding-chunks.mjs';

function mergeList(before = [], after = [], key, name) {
  const items = new Map(before.map(item => [key(item), structuredClone(item)]));
  for (const item of after) {
    const id = key(item);
    if (!id) throw new Error(`${name} 缺少唯一 ID`);
    if (items.has(id) && !isDeepStrictEqual(items.get(id), item))
      throw new Error(`${name} 与已有人工内容冲突：${id}；请保留原条目或使用新的唯一 ID`);
    items.set(id, structuredClone(item));
  }
  return [...items.values()];
}
export function mergeCapability(existing, proposed) {
  if (!existing) return structuredClone(proposed);
  if (existing.featureId !== proposed.featureId) throw new Error('扩充不能改变特性 ID');
  const result = structuredClone(existing);
  for (const [field, key] of [['entryPoints', x => x.snapshotId], ['reviewDocuments', x => x.snapshotId],
    ['scenarios', x => x.id], ['routes', x => x.id], ['projectSignals', x => x.id]]) {
    result[field] = mergeList(existing[field], proposed[field], key, field);
  }
  // Existing top-level policies, route defaults and custom fields remain authoritative.
  for (const [key, value] of Object.entries(proposed)) if (!(key in result)) result[key] = value;
  return result;
}
export function registerConfirmedDocuments(scenarios, documents) {
  scenarios.entryPoints ||= []; scenarios.reviewDocuments ||= [];
  const urls = new Map(); const ids = new Set();
  for (const entry of scenarios.entryPoints) {
    const url = onboardingUrl(entry.officialUrl);
    if (ids.has(entry.snapshotId) || urls.has(url)) throw new Error('官网入口 ID 或链接重复');
    ids.add(entry.snapshotId); urls.set(url, entry);
  }
  for (const doc of documents.filter(d => d.included)) {
    let entry = urls.get(doc.url);
    if (!entry) {
      const id = documentId(doc.url);
      if (ids.has(id)) throw new Error('文档 ID 冲突：' + id);
      entry = { snapshotId: id, title: doc.title, officialUrl: doc.url };
      scenarios.entryPoints.push(entry); urls.set(doc.url, entry); ids.add(id);
    }
    const review = scenarios.reviewDocuments.find(d => d.snapshotId === entry.snapshotId);
    if (review) review.role = doc.role;
    if (!review) scenarios.reviewDocuments.push({ snapshotId: entry.snapshotId, role: doc.role });
  }
  return scenarios;
}
export function nextPackageVersion(version = '1.0.0') {
  const parts = version.split('.').map(Number); parts[2]++; return parts.join('.');
}
