// 预检处理台账属于过程记录，不进入交付报告。多个候选可关联同一个问题或待核项。
export function checkPreflightDispositions(report, preflight) {
  const submitted = report.preflightChecks ?? [];
  const errors = [];
  const candidates = new Map((preflight.preflightCandidates || []).map(item => [item.id, item]));
  const findings = new Set((Array.isArray(report.findings) ? report.findings : []).map(item => item?.id));
  const pending = new Set((Array.isArray(report.pendingVerifications) ? report.pendingVerifications : []).map(item => item?.id));
  const seen = new Set();
  if (!Array.isArray(submitted)) return { records: [], errors: ['preflightChecks 必须为数组'] };
  const records = [];
  for (const [index, record] of submitted.entries()) {
    if (!record?.ids) { records.push(record); continue; }
    const {ids, ...shared} = record;
    const group = Array.isArray(ids) ? ids.map(id => candidates.get(id)) : [];
    const first = group[0];
    if (record.id !== undefined || group.length < 2 || record.status !== 'excluded' ||
        !group.every(item => item && !item.details?.requiresExampleReview && item.priority !== 'high' &&
          (['code-formatting-anomaly', 'unlabeled-code-fence'].includes(item.type) || item.type?.startsWith('punctuation-')) &&
          item.type === first.type && item.details?.ruleId === first.details?.ruleId)) {
      const rules = [...new Set(group.filter(Boolean).map(item => `${item.type}/${item.details?.ruleId ?? '(无ruleId)'}`))];
      const invalid = group.filter(item => !item || item.details?.requiresExampleReview || item.priority === 'high' ||
        !(['code-formatting-anomaly', 'unlabeled-code-fence'].includes(item.type) || item.type?.startsWith('punctuation-')));
      errors.push(`preflightChecks[${index}]：合并排除仅适用于同类同规则的低风险格式候选，必须提供至少两个有效 ids；本组 ${group.length} 项，类型/规则：${rules.join('、')}；未知或不可合并项 ${invalid.length} 个。请按 type 和 details.ruleId 拆分，仅在具体排除依据共同适用时合并；单项使用 id，高风险及 requiresExampleReview 项逐项复核。本组未计入已复核覆盖。`);
      continue;
    }
    records.push(...ids.map(id => ({...shared, id})));
  }
  for (const [index, record] of records.entries()) {
    const label = `preflightChecks[${index}] ${record?.id || ''}`;
    if (!candidates.has(record?.id) || seen.has(record.id)) { errors.push(`${label} 引用了未知或重复的预检候选`); continue; }
    seen.add(record.id);
    const candidate = candidates.get(record.id);
    const convertedSource = (candidate.locations || []).some(location => (preflight.documents || []).some(document =>
      [document.sourcePath, document.canonicalUrl, document.sourceUrl].filter(Boolean).includes(location.source) &&
      (document.retrievalMethod !== 'local_file' || document.sourceFormat === 'html')));
    if (preflight.sourceReviewVersion === '1.0' &&
        (candidate.type === 'conversion-artifact' || candidate.details?.requiresSourceReview ||
          convertedSource && record.status === 'confirmed' && ['code-formatting-anomaly', 'unlabeled-code-fence'].includes(candidate.type))) {
      const review = record.sourceReview;
      if (!review || !['original_issue', 'tool_artifact', 'unresolved'].includes(review.result) ||
          typeof review.observation !== 'string' || !review.observation.trim())
        errors.push(`${label} 必须提供 sourceReview 原文复核结果和 observation；无法复核时登记 unresolved/pending`);
      else if (review.result === 'unresolved') {
        if (record.status !== 'pending') errors.push(`${label} 原文未复核必须保留 pending`);
      } else {
        const refs = review.evidenceRefs;
        const evidence = new Map((Array.isArray(report.evidence) ? report.evidence : []).map(item => [item.id, item]));
        if (!['raw_response', 'original_html', 'official_page'].includes(review.format) ||
            !Array.isArray(refs) || !refs.length || refs.some(id => {
              const item = evidence.get(id);
              return !item || !['official_api', 'official_guide', 'target', 'internal'].includes(item.type) ||
                typeof item.source !== 'string' || !item.source.trim() || !/^[a-f0-9]{64}$/i.test(item.sha256 || '') ||
                !Number.isFinite(Date.parse(item.capturedAt));
            })) errors.push(`${label} 原文复核必须关联带来源、抓取时间和 SHA-256 的原始证据，并注明 format`);
        if (review.result === 'tool_artifact' && record.status !== 'excluded')
          errors.push(`${label} 工具伪影必须 excluded，不能作为文档问题扣分`);
        if (review.result === 'original_issue' && record.status !== 'confirmed')
          errors.push(`${label} 原文问题必须 confirmed 并关联问题`);
      }
    }
    if (!['confirmed', 'pending', 'excluded'].includes(record.status) || typeof record.reason !== 'string' || !record.reason.trim())
      errors.push(`${label} 必须提供处理状态及具体依据`);
    for (const [field, ids] of [['findingRefs', findings], ['pendingRefs', pending]]) {
      if (record[field] !== undefined && (!Array.isArray(record[field]) || record[field].some(id => typeof id !== 'string' || !ids.has(id))))
        errors.push(`${label}.${field} 必须引用报告中的有效编号`);
    }
    if (candidates.get(record.id)?.type === 'image-text-consistency' || candidates.get(record.id)?.kind === 'image-text-consistency') {
      if (record.status !== 'pending' && (!record.visualEvidence || typeof record.visualEvidence.observation !== 'string' || !record.visualEvidence.observation.trim() || record.visualEvidence.imageUrl !== candidates.get(record.id)?.details?.imageUrl))
        errors.push(`${label} 图文核对必须记录匹配的 imageUrl 和实际观察 observation；未读图须登记 pending`);
    }
    if (record.status === 'excluded' && candidates.get(record.id)?.details?.requiresExampleReview &&
        (typeof record.exampleReview !== 'string' || !record.exampleReview.trim()))
      errors.push(`${label} 排除语义或示例候选必须提供 exampleReview，说明原文参数、字段条件或跨文档作用域的实际检查结果`);
    if (record.status === 'confirmed' && (!Array.isArray(record.findingRefs) || !record.findingRefs.length))
      errors.push(`${label} 确认的问题必须关联 findings`);
    if (record.status === 'pending' && (!Array.isArray(record.pendingRefs) || !record.pendingRefs.length))
      errors.push(`${label} 待核问题必须关联 pendingVerifications`);
    if (record.status === 'excluded' && (record.findingRefs?.length || record.pendingRefs?.length))
      errors.push(`${label} 排除项仅留内部依据，不应关联交付问题或待核项`);
  }
  for (const id of candidates.keys()) if (!seen.has(id)) errors.push(`${id} 尚未复核：必须确认并关联问题、关联待核项或说明排除理由`);
  return { records, errors };
}
