// Validate the reviewer's justification, not the truth of its prose.
export function validateFindingAdmission(report) {
  if (report.findingAdmissionVersion === undefined) return [];
  if (report.findingAdmissionVersion !== '1.0') return ['findingAdmissionVersion 必须为 1.0'];
  const errors = [];
  const evidenceIds = new Set((Array.isArray(report.evidence) ? report.evidence : []).map(item => item?.id));
  const nonempty = value => typeof value === 'string' && value.trim().length > 0;
  for (const [index, finding] of (Array.isArray(report.findings) ? report.findings : []).entries()) {
    if (!finding || typeof finding !== 'object') continue;
    const path = `findings[${index}].admission`;
    if (finding.status === 'pending') errors.push(`${path}：未证明缺陷的疑问必须移至 pendingVerifications，不得作为正式问题扣分`);
    const admission = finding.admission;
    if (!admission || typeof admission !== 'object' || Array.isArray(admission)) {
      errors.push(`${path} 必须提供问题准入依据`);
      continue;
    }
    if (!['omission', 'difference', 'other'].includes(admission.kind)) errors.push(`${path}.kind 枚举无效`);
    const fields = ['basis', 'evidenceAssessment'];
    if (admission.kind === 'omission') fields.push('coverageObligation');
    if (admission.kind === 'difference') fields.push('alternativesExcluded');
    if (finding.suggestedRewrite !== undefined) fields.push('rewriteBasis');
    for (const field of fields) if (!nonempty(admission[field])) errors.push(`${path}.${field} 必须说明具体依据`);
    if (!Array.isArray(admission.evidenceRefs) || !admission.evidenceRefs.length) errors.push(`${path}.evidenceRefs 必须引用准入证据`);
    else for (const ref of admission.evidenceRefs) {
      if (!evidenceIds.has(ref)) errors.push(`${path}.evidenceRefs 引用了不存在的 ${ref}`);
      if ((!Array.isArray(finding.evidenceRefs) || !finding.evidenceRefs.includes(ref))) errors.push(`${path}.evidenceRefs 必须属于该问题的 evidenceRefs：${ref}`);
    }
  }
  return errors;
}
