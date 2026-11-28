const text = value => typeof value === 'string' && !!value.trim();

export function validateReviewCompletion(report) {
  const value = report.reviewCompletion;
  if (value === undefined) return [];
  const arrays = ['documents', 'missingDocuments', 'unreviewedCandidates', 'pendingVerificationIds', 'limitedStructureChecks', 'blockReasons'];
  if (!value || value.version !== '1.0' || !['completed', 'partial', 'blocked'].includes(value.status) ||
      arrays.some(key => !Array.isArray(value[key])) ||
      ['totalDocuments', 'reviewedDocuments', 'missingDocumentCount', 'validationErrorCount'].some(key => !Number.isInteger(value[key]) || value[key] < 0))
    return ['reviewCompletion 结构无效'];
  if (value.documents.some(item => !item || !text(item.id) || !text(item.note) ||
      !['reviewed', 'partial', 'unreviewed', 'blocked'].includes(item.status) || (item.status !== 'reviewed' && !text(item.nextAction))) ||
      new Set(value.documents.map(item => item.id)).size !== value.documents.length ||
      value.totalDocuments !== value.documents.length || value.reviewedDocuments !== value.documents.filter(item => item.status === 'reviewed').length)
    return ['reviewCompletion 逐篇记录或计数无效'];
  if (value.resumeRequired !== (value.status !== 'completed')) return ['reviewCompletion.resumeRequired 与状态不一致'];
  if (value.status === 'completed' && (!value.totalDocuments || value.reviewedDocuments !== value.totalDocuments ||
      value.missingDocumentCount || value.missingDocuments.length || value.unreviewedCandidates.length || value.pendingVerificationIds.length ||
      value.limitedStructureChecks.length || value.blockReasons.length || value.validationErrorCount || report.pendingVerifications?.length ||
      report.reviewCoverage?.unresolved || report.reviewScope?.missing || report.sourceIntegrity?.status === 'failed' ||
      report.structureReview?.checks?.some(item => item.status === 'limited')))
    return ['reviewCompletion 存在未完成工作，不能声明 completed'];
  return [];
}

// Completion describes work performed, independently of document quality and admission gates.
export function applyReviewCompletion(report, preflight, scope, validationErrors = []) {
  if (preflight?.reviewCompletionVersion !== '1.0') {
    // Never accept a model-supplied completion claim without the versioned input ledger.
    delete report.reviewCompletion;
    return [];
  }
  const errors = [];
  const documents = preflight.documents || [];
  const expected = new Map(documents.map(doc => [doc.id, doc]));
  const submitted = report.documentReviews ?? [];
  const records = new Map();
  if (!Array.isArray(submitted)) errors.push('documentReviews 必须为数组');
  else for (const record of submitted) {
    if (!record || !expected.has(record.id) || records.has(record.id)) {
      errors.push('documentReviews 含未知或重复文档 ID'); continue;
    }
    records.set(record.id, record);
    if (!['reviewed', 'partial', 'unreviewed', 'blocked'].includes(record.status) || !text(record.note) ||
        (record.status !== 'reviewed' && !text(record.nextAction)))
      errors.push(`documentReviews ${record.id} 必须记录有效状态、note 和未完成项的 nextAction`);
  }
  const items = documents.map(doc => {
    const record = records.get(doc.id);
    const valid = record && ['reviewed', 'partial', 'unreviewed', 'blocked'].includes(record.status) && text(record.note) &&
      (record.status === 'reviewed' || text(record.nextAction));
    return {id: doc.id, source: doc.sourcePath || doc.canonicalUrl || doc.sourceUrl,
      status: valid ? record.status : 'unreviewed', note: valid ? record.note : '未提交有效的逐篇阅读记录',
      nextAction: valid ? record.nextAction || null : '读取该文档全部确认范围，提交阅读结论和剩余工作'};
  });
  const unfinished = items.filter(item => item.status !== 'reviewed');
  const pending = Array.isArray(report.pendingVerifications) ? report.pendingVerifications.map(item => item.id) : [];
  const unreviewedCandidates = report.reviewCoverage?.items?.filter(item => item.status === 'unreviewed').map(item => item.id) || [];
  const structural = report.structureReview?.checks?.filter(item => item.status === 'limited').map(item => item.id) || [];
  const missingDocuments = scope?.documents?.filter(doc => doc.status === 'missing') || [];
  const missing = Math.max(scope?.missing || 0, missingDocuments.length);
  const blocked = report.sourceIntegrity?.status === 'failed' || !items.length || items.every(item => item.status === 'blocked');
  const blockReasons = [
    ...(report.sourceIntegrity?.status === 'failed' ? report.sourceIntegrity.errors?.length ? report.sourceIntegrity.errors : ['来源完整性失败，须核对原始资料及哈希'] : []),
    ...(!items.length ? ['没有可审查文档'] : []),
    ...(items.length && items.every(item => item.status === 'blocked') ? ['全部文档阻塞，按逐篇 nextAction 处理'] : []),
  ];
  const complete = !blocked && !unfinished.length && !pending.length && !missing && !unreviewedCandidates.length &&
    !structural.length && !validationErrors.length && !errors.length;
  report.reviewCompletion = {version: '1.0', status: blocked ? 'blocked' : complete ? 'completed' : 'partial',
    totalDocuments: items.length, reviewedDocuments: items.length - unfinished.length,
    documents: items, missingDocuments, missingDocumentCount: missing, unreviewedCandidates,
    pendingVerificationIds: pending, limitedStructureChecks: structural,
    blockReasons,
    validationErrorCount: validationErrors.length + errors.length,
    resumeRequired: !complete,
    conclusionLimit: '完成状态仅表示本次声明范围的审查工作进度；与文档质量评分和接入门禁分别表达，不代表穷尽所有问题。'};
  return errors;
}
