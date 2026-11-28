export const REVIEW_ROLES = { guide: '开发指南', practice: '实践文档', ux: 'UX 设计', api: 'API 参考' };

export function reviewDocuments(data) {
  const entries = new Map((data.entryPoints || []).map(entry => [entry.snapshotId, entry]));
  const definitions = data.reviewDocuments || [];
  const seen = new Set();
  return definitions.map(item => {
    const entry = entries.get(item.snapshotId);
    if (!entry || !REVIEW_ROLES[item.role] || seen.has(item.snapshotId)) throw new Error('审查文档清单引用无效或重复');
    seen.add(item.snapshotId);
    return { id: entry.snapshotId, title: entry.title, url: entry.officialUrl, role: item.role, roleLabel: REVIEW_ROLES[item.role] };
  });
}
