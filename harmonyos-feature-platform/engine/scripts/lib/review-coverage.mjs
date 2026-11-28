const text = value => typeof value === 'string' && value.trim();
const identity = value => {
  try { const url = new URL(value); url.hash = ''; url.search = ''; return url.href; } catch { return value; }
};
export function buildReviewScope(task, documents, available = [], manifest = {}) {
  const actual = documents.map(doc => ({ title: doc.title || doc.id, source: doc.sourcePath || doc.canonicalUrl || doc.sourceUrl, url: doc.canonicalUrl || doc.sourceUrl }));
  const requested = task.reviewScope === 'feature' ? task.reviewDocuments.map(id => {
    const entry = available.find(item => item.id === id);
    if (!entry) throw new Error('审查范围中的文档已变化');
    const snapshot = manifest.snapshots?.find(item => identity(item.requestedUrl || item.officialUrl) === identity(entry.url));
    const doc = actual.find(item => identity(item.url) === identity(entry.url) || (snapshot && (item.source?.endsWith('/' + snapshot.localPath) || item.source?.endsWith('\\' + snapshot.localPath))));
    return { ...entry, status: doc ? 'included' : 'missing', source: doc?.source || null };
  }) : actual.map((doc, index) => ({ ...doc, id: 'INPUT-' + (index + 1), status: 'included', roleLabel: '提供的资料' }));
  if (task.reviewScope === 'feature') {
    for (const [index, doc] of actual.entries()) {
      if (requested.some(item => item.source === doc.source || doc.url && identity(item.url) === identity(doc.url))) continue;
      requested.push({...doc,id:'SUPPLEMENT-'+(index+1),status:'included',roleLabel:'补充资料'});
    }
  }
  return { mode: task.reviewScope || 'provided', documents: requested, actualDocuments: actual, missing: requested.filter(item => item.status === 'missing').length };
}

const excludedCalls = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'constructor', 'return', 'typeof', 'Number', 'String', 'Boolean', 'Array', 'Map', 'Set', 'Promise', 'log', 'error', 'warn', 'info', 'then']);
// 风险分级只决定取证优先级，不直接确认技术事实。
export function classifyReviewCandidate(item) {
  const term = String(item.term || '');
  const quotes = (item.occurrences || []).map(value => value.quote || '').join('\n');
  if (/\b(?:ohos\.)?permission\.|requestPermissionsFromUser|checkAccessToken/.test(term))
    return { category: 'permission', priority: 'high', reason: '权限或授权前置条件' };
  if (/compileSdkVersion|compatibleSdkVersion|targetSdkVersion|sdkApiVersion/.test(term) ||
      /必须|禁止|需要权限|版本要求|最低版本/.test(quotes))
    return { category: 'prerequisite', priority: 'high', reason: '明确的版本、权限或强制前置条件' };
  if (item.kind === 'api' && /new\s+[\w.$]+\s*\(/.test(quotes))
    return { category: 'constructor', priority: 'low', reason: '构造调用，先保留线索，不要求逐个独立取证' };
  if (item.kind === 'api' && /(?:function\s+|(?:const|let|var)\s+|^\s*)([A-Za-z_$][\w$]*)\s*(?:=|\([^)]*\)\s*\{)/m.test(quotes))
    return { category: 'local_call', priority: 'low', reason: '可能是局部函数或方法定义，需先确认是否属于系统 API' };
  return { category: item.kind === 'term' ? 'terminology' : item.kind, priority: 'medium', reason: '一般接口、枚举或术语对照线索' };
}

export function buildReviewInventory(documents) {
  const found = new Map();
  const add = (kind, term, source, line, quote) => {
    const key = kind + ':' + term;
    let entry = found.get(key);
    if (!entry) { entry = { id: 'RC-' + String(found.size + 1).padStart(4, '0'), kind, term, occurrences: [], count: 0 }; found.set(key, entry); }
    entry.count++;
    // 同一个名称在同一文档保留首个定位；出现次数单独统计。
    if (!entry.occurrences.some(item => item.source === source)) entry.occurrences.push({ source, line, quote: quote.trim().slice(0, 240) });
  };
  for (const doc of documents) {
    const source = doc.canonicalUrl || doc.sourceUrl || doc.sourcePath;
    String(doc.contentMarkdown || '').split('\n').forEach((original, index) => {
      const line = original.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, '');
      for (const match of line.matchAll(/\b([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/g)) {
        if (!excludedCalls.has(match[1].split('.').at(-1))) add('api', match[1] + '()', source, index + 1, original);
      }
      for (const match of line.matchAll(/\b(?:[A-Za-z_$][\w$]*\.)*([A-Z][A-Z0-9_]{2,})\b/g)) {
        if (!['API', 'SDK', 'JSON', 'HTML', 'HTTPS', 'CPU', 'GPU'].includes(match[1])) add('enum', match[0], source, index + 1, original);
      }
      for (const match of line.matchAll(/[\u4e00-\u9fff]{1,10}(?:布局|模板)/g)) {
        const term = match[0].replace(/^(?:支持|使用|采用|提供|包含|闪控球|闪控窗)+/, '');
        if (term.length > 2) add('term', term, source, index + 1, original);
      }
    });
  }
  const items = [...found.values()].map(item => ({ ...item, assessment: classifyReviewCandidate(item) }));
  return { schemaVersion: '1.1', items, instructions: '候选清单用于核验覆盖，不代表已确认问题。逐项比较文档中的 API、枚举及模板名称，核对来源、作用域和版本；相似名称不能直接判为冲突。' };
}

const externalTypes = new Set(['official_api', 'official_guide', 'sdk', 'build']);
const priorities = { low: 0, medium: 1, high: 2 };

export function applyReviewCoverage(report, inventory, scope) {
  if (['findings', 'evidence', 'pendingVerifications'].some(key => !Array.isArray(report[key]) || report[key].some(item => !item || typeof item !== 'object')))
    throw new Error('报告问题、证据及待核项必须为对象数组');
  const decisions = report.crossChecks || [];
  if (!Array.isArray(decisions)) throw new Error('crossChecks 必须是核验记录数组');
  const inventoryById = new Map(inventory.items.map(item => [item.id, item]));
  const findingById = new Map(report.findings.map(item => [item.id, item]));
  const evidence = new Map(report.evidence.map(item => [item.id, item]));
  const seen = new Set();
  const errors = [];
  const structural = (decision, index, message) => errors.push({ severity: 'error', code: 'invalid_coverage_record',
    path: `crossChecks[${index}]`, candidateId: decision?.id || null, message });
  for (const [index, decision] of decisions.entries()) {
    if (!inventoryById.has(decision?.id) || seen.has(decision.id)) { structural(decision, index, '引用了未知或重复的核验项'); continue; }
    seen.add(decision.id);
    if (!['verified', 'mismatch', 'pending', 'not_applicable'].includes(decision.status) || !text(decision.reason)) structural(decision, index,
      `核验状态或依据缺失：status 必须为 verified/mismatch/pending/not_applicable，当前为 ${JSON.stringify(decision.status) ?? '未提供'}；reason 必须为非空字符串`);
    for (const field of ['findingRefs', 'evidenceRefs'])
      if (decision[field] !== undefined && (!Array.isArray(decision[field]) || decision[field].some(id => !text(id)))) structural(decision, index, `${field} 必须是非空 ID 组成的数组`);
    if (decision.focus !== undefined && !['mechanism', 'signature', 'version', 'terminology'].includes(decision.focus)) structural(decision, index, '核验层级 focus 无效');
    if (decision.priority !== undefined && (!(Object.hasOwn(priorities, decision.priority)) || !text(decision.priorityReason))) structural(decision, index, '风险优先级或说明无效');
  }
  if (errors.length) {
    const error = new Error(errors.map(item => `${item.path}${item.candidateId ? ' ' + item.candidateId : ''}：${item.message}`).join('；'));
    error.diagnostics = errors;
    throw error;
  }
  const byId = new Map(decisions.map(item => [item.id, item]));
  const diagnostics = [];
  const items = inventory.items.map(candidate => {
    const decision = byId.get(candidate.id);
    const assessment = candidate.assessment || classifyReviewCandidate(candidate);
    const priority = decision?.priority && priorities[decision.priority] > priorities[assessment.priority] ? decision.priority : assessment.priority;
    const modelAssessment = decision ? structuredClone(decision) : null;
    const modelStatus = decision?.status || 'unrecorded';
    const focus = decision?.focus || (candidate.kind === 'term' ? 'terminology' : 'signature');
    const reasons = [];
    const warn = (code, message) => {
      const item = { severity: 'warning', code, candidateId: candidate.id, term: candidate.term, message };
      diagnostics.push(item); reasons.push(item);
    };
    const missingEvidence = (decision?.evidenceRefs || []).filter(id => !evidence.has(id));
    const missingFindings = (decision?.findingRefs || []).filter(id => !findingById.has(id));
    if (missingEvidence.length) warn('missing_evidence_reference', `关联证据尚未纳入组装结果：${missingEvidence.join('、')}`);
    if (missingFindings.length) warn('missing_finding_reference', `关联问题尚未纳入组装结果：${missingFindings.join('、')}`);
    const linked = (decision?.evidenceRefs || []).map(id => evidence.get(id)).filter(Boolean);
    const independent = linked.filter(item => externalTypes.has(item.type));
    if (modelStatus === 'not_applicable' && /通用|非特性|非系统|不属于.*特性/.test(decision.reason) &&
        !text(decision.exampleReview))
      warn('example_review_missing', '排除签名取证不能排除示例正确性；请用 exampleReview 记录参数、单位、字面量及路径检查结果，或登记待核');
    const needsVersion = focus === 'version' || focus === 'signature' || (priority === 'high' && candidate.kind !== 'term');
    const hasVersion = independent.some(item => !!text(item.version));
    if (modelStatus === 'verified') {
      if (!independent.length) warn('independent_evidence_missing', '未关联可用于核验的官方、SDK 或构建证据');
      if (needsVersion && independent.length && !hasVersion) warn('version_not_established', '核验层级需要版本依据，但关联的独立证据未明确版本；不能从目标文档或其他功能版本推填');
    }
    if (modelStatus === 'mismatch' && !decision.findingRefs?.length) warn('finding_not_linked', '差异尚未关联问题记录');
    let effectiveStatus = decision?.status || 'unreviewed';
    if (reasons.length) effectiveStatus = 'pending';
    return { ...candidate, assessment: { ...assessment, priority }, modelStatus, modelAssessment,
      focus, status: effectiveStatus, reason: decision?.reason || '尚未记录逐项核验结论',
      findingRefs: decision?.findingRefs || [], evidenceRefs: decision?.evidenceRefs || [],
      programCheck: { status: reasons.length ? 'needs_evidence' : decision && modelStatus !== 'pending' ? 'passed' : 'not_assessed',
        version: needsVersion ? hasVersion ? 'provided' : 'not_established' : 'not_required_for_focus', messages: reasons.map(item => item.message) },
    };
  });
  const unreviewed = items.filter(item => item.status === 'unreviewed');
  const reviewedPending = items.filter(item => item.status === 'pending');
  // pending 保留旧版“未解决总数”语义，避免改变已有门禁；新字段明确区分两类。
  const pending = [...unreviewed, ...reviewedPending];
  const critical = pending.filter(item => item.assessment.priority === 'high');
  report.reviewScope = scope;
  const verified = items.filter(item => item.status === 'verified').length;
  const mismatched = items.filter(item => item.status === 'mismatch').length;
  const excluded = items.filter(item => item.status === 'not_applicable').length;
  report.reviewCoverage = { verified, mismatched, excluded, assessed: verified + mismatched + excluded,
    conclusionLimit: '核验结论仅适用于逐项记录的 focus 与主张；排除项不计入已核验，签名核验不代表返回语义、示例或全部技术主张一致。', policy: 'critical_only', total: items.length, pending: pending.length, checked: verified + mismatched,
    unreviewed: unreviewed.length, reviewedPending: reviewedPending.length, unresolved: pending.length,
    criticalPending: critical.length, warningCount: diagnostics.length, diagnostics, items };
  report.pendingVerifications = report.pendingVerifications.filter(item => item.id !== 'PV-COVERAGE');
  if (pending.length || scope.missing) report.pendingVerifications.push({ id: 'PV-COVERAGE', priority: critical.length || scope.missing ? 'high' : 'medium',
    claim: '所选文档与技术候选存在未复核或已复核待核项',
    reason: `缺失文档 ${scope.missing} 篇；未复核 ${unreviewed.length} 项；已复核待核 ${reviewedPending.length} 项；未解决共 ${pending.length}/${items.length} 项，其中关键项 ${critical.length} 项。未复核表示模型未提交逐项结论，不代表已判断证据不足。一般候选缺口不单独阻断交付或升级接入门禁。`,
    requiredEvidence: '未复核项需先完成逐项复核；已复核待核项按具体原因补充证据或版本依据：' + pending.map(item => item.id + ' ' + item.term + (item.status === 'unreviewed' ? '（未复核）' : '（已复核待核）')).join('；') });
  return report.reviewCoverage;
}
