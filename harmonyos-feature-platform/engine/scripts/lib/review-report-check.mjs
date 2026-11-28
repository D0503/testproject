import { registerReviewIssues } from './review-issue-metadata.mjs';
import { assembleReport, alignInternalConflictQuotes, readDirectReport } from './report-parts.mjs';
import { applyReviewCoverage } from './review-coverage.mjs';
import { checkPreflightDispositions } from './review-preflight-checks.mjs';
import { validateReport, deriveIntegrationGate } from '../validate-report.mjs';
import {applyReviewCompletion} from './review-completion.mjs';
import {assembleReviewRecords, normalizeReviewReport} from './review-submission.mjs';
import {checkGroupDispositions, resolveSDKReview} from './review-groups.mjs';

// 提交前自检和平台最终检查共用；不写文件，也不修改模型的 crossChecks。
export async function checkReviewReport({ manifest, report: document, records, readJSON, base = {}, inventory, scope, preflight, groupReview }) {
  if ([manifest, document, records].filter(value => value !== undefined).length !== 1) throw new Error('只能提交完整报告、分片清单或逐项记录之一');
  // Direct submissions are complete snapshots; no implicit merge with old findings.
  const report = normalizeReviewReport(records !== undefined ? assembleReviewRecords(records, base)
    : document !== undefined ? readDirectReport(document) : await assembleReport(manifest, readJSON, base), preflight);
  if (preflight?.findingAdmissionVersion === '1.0') report.findingAdmissionVersion = '1.0';
  delete report.reviewCompletion; // Always derive it from this submission and current preflight.
  const quoteChanges = alignInternalConflictQuotes(report);
  const errors = [], diagnostics = [];
  errors.push(...checkGroupDispositions(report, groupReview));
  const sdkReview = groupReview ? resolveSDKReview(report, groupReview) : null;
  if (sdkReview) errors.push(...sdkReview.errors);
  if (groupReview) report.groupReview = {version: groupReview.version, fingerprint: groupReview.fingerprint,
    groups: groupReview.groups.map(item => ({id: item.id, role: item.role})), sdkStatus: groupReview.sdkIndex.status,
    sdkReason: groupReview.sdkIndex.reason, sdkVerification: sdkReview.summary, candidateCount: groupReview.candidateRefs.length};
  if (groupReview && Array.isArray(report.pendingVerifications)) report.pendingVerifications = report.pendingVerifications.filter(item => item.id !== 'PV-SDK-REVIEW');
  if ((groupReview?.sdkIndex.status === 'unavailable' || sdkReview?.summary.pending) && Array.isArray(report.pendingVerifications)) {
    report.pendingVerifications = report.pendingVerifications.filter(item => item.id !== 'PV-SDK-REVIEW');
    report.pendingVerifications.push({id: 'PV-SDK-REVIEW', priority: 'medium', claim: '本轮未完成独立 SDK 声明核验',
      reason: groupReview.sdkIndex.status === 'unavailable' ? groupReview.sdkIndex.reason : `${sdkReview.summary.pending} 个声明文件仍有待核范围`, requiredEvidence: '配置对应版本 SDK 和声明范围后继续核对；现有官方证据不能冒充本机 SDK 核验结果'});
  }
  if (preflight?.input?.reviewedSources !== undefined && report.input?.reviewedSources !== preflight.input.reviewedSources)
    errors.push('报告审查范围与预检不一致');
  if (['1.0', '1.1'].includes(preflight?.structureReviewVersion) && report.structureReview === undefined)
    errors.push('本次预检要求 structureReview 结构检查摘要，不得整体遗漏');
  if (preflight?.structureReviewVersion === '1.1' && report.structureReview && report.structureReview.version !== '1.1')
    errors.push('本次预检要求 structureReview.version 为 1.1，使用三类结构检查');
  let preflightDispositions;
  let coverageSummary;
  if (inventory) {
    try {
      const coverage = applyReviewCoverage(report, inventory, scope);
      const { total, checked, pending, unreviewed, reviewedPending, unresolved, criticalPending, warningCount, verified, mismatched, excluded, assessed } = coverage;
      coverageSummary = { total, checked, pending, unreviewed, reviewedPending, unresolved, criticalPending, warningCount, verified, mismatched, excluded, assessed };
      diagnostics.push(...coverage.diagnostics);
    } catch (error) { errors.push(error.message); diagnostics.push(...(error.diagnostics || [])); }
  }
  if (preflight) report.sourceIntegrity = structuredClone(preflight.sourceIntegrity);
  if (preflight?.preflightDispositionVersion === '1.0') {
    const checked = checkPreflightDispositions(report, preflight);
    preflightDispositions = checked.records;
    errors.push(...checked.errors);
    const artifactReviews = checked.records.filter(item => item?.sourceReview)
      .map(item => ({candidateId: item.id, ...structuredClone(item.sourceReview)}));
    if (artifactReviews.length) report.sourceIntegrity.artifactReviews = artifactReviews;
  }
  // 排除项及其依据仅进入内部反馈，正式 JSON/Markdown 只保留问题和待核项。
  delete report.preflightChecks;
  if (['findings', 'evidence', 'dimensions', 'pendingVerifications'].every(key => Array.isArray(report[key]) && report[key].every(item => item && typeof item === 'object'))) {
    report.integrationGate = deriveIntegrationGate(report);
    const label = { blocked: '不合格', insufficient_evidence: '证据不足' }[report.integrationGate];
    if (label && report.verdict && typeof report.verdict === 'object') report.verdict.label = label;
  }
  if (Array.isArray(report.findings)) errors.push(...registerReviewIssues(report));
  const checked = validateReport(report);
  errors.push(...checked.errors);
  errors.push(...applyReviewCompletion(report, preflight, scope, errors));
  return { valid: errors.length === 0, errors, diagnostics, report, coverageSummary, quoteChanges, preflightDispositions };
}
