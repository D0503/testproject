import test from 'node:test';
import assert from 'node:assert/strict';
import {applyReviewCompletion, validateReviewCompletion} from '../engine/scripts/lib/review-completion.mjs';
import {checkReviewReport} from '../engine/scripts/lib/review-report-check.mjs';
import {DIMENSIONS} from '../engine/scripts/validate-report.mjs';
import {renderMarkdown} from '../engine/scripts/render-report.mjs';

const preflight = {reviewCompletionVersion: '1.0', documents: [{id: 'A', sourcePath: '/A.md'}, {id: 'B', sourcePath: '/B.md'}],
  sourceIntegrity: {status: 'verified', manifestUsed: false, items: [], warnings: []}};
const reviewed = id => ({id, status: 'reviewed', note: '已读全部确认范围，完成上下文比较'});
const base = () => ({reviewVersion: '1.1', mode: 'document-review', input: {kind: 'directory', value: '/fixture', reviewedSources: 2},
  sourceIntegrity: preflight.sourceIntegrity, verdict: {label: '合格', score: 100, summary: '本次结论'},
  dimensions: DIMENSIONS.map(([id, name, weight]) => ({id, name, weight, score: 100, notes: '已检查'})),
  findings: [], evidence: [], pendingVerifications: []});

test('纳入资料不表示已读，遗漏逐篇记录保留具体续做范围', () => {
  const report = {...base(), documentReviews: [reviewed('A')], reviewCompletion: {status: 'completed'}};
  assert.deepEqual(applyReviewCompletion(report, preflight, {missing: 0}), []);
  assert.equal(report.reviewCompletion.status, 'partial');
  assert.equal(report.reviewCompletion.reviewedDocuments, 1);
  assert.equal(report.reviewCompletion.documents[1].id, 'B');
  assert.match(report.reviewCompletion.documents[1].nextAction, /读取/);
  assert.doesNotMatch(renderMarkdown(report), /审查完成状态|部分完成/);
});

test('待核、未复核、缺失资料、结构限制和校验错误分别阻止完成；来源失败显示阻塞', () => {
  for (const update of [
    {pendingVerifications: [{id: 'PV-1'}]},
    {reviewCoverage: {items: [{id: 'RC-1', status: 'unreviewed'}]}},
    {structureReview: {checks: [{id: 'content_roles', status: 'limited'}]}},
    {sourceIntegrity: {status: 'failed'}},
  ]) {
    const report = {...base(), documentReviews: [reviewed('A'), reviewed('B')], ...update};
    applyReviewCompletion(report, preflight, {missing: 0});
    assert.notEqual(report.reviewCompletion.status, 'completed');
  }
  for (const [scope, errors] of [[{missing: 1}, []], [{missing: 0}, ['invalid evidence']]]) {
    const report = {...base(), documentReviews: [reviewed('A'), reviewed('B')]};
    applyReviewCompletion(report, preflight, scope, errors);
    assert.equal(report.reviewCompletion.status, 'partial');
  }
  const report = {...base(), sourceIntegrity: {status: 'failed'}};
  applyReviewCompletion(report, preflight);
  assert.equal(report.reviewCompletion.status, 'blocked');
});

test('中断报告可交付且保留续做记录，恢复后完成；质量门禁分别表达', async () => {
  const draft = {...base(), documentReviews: [reviewed('A'), {id: 'B', status: 'partial', note: '只读前两节', nextAction: '继续第三节'}]};
  const partial = await checkReviewReport({report: draft, preflight});
  assert.equal(partial.valid, true, partial.errors.join(';'));
  assert.equal(partial.report.reviewCompletion.status, 'partial');
  assert.equal(partial.report.integrationGate, 'pass');
  const restored = await checkReviewReport({manifest: {parts: [{kind: 'metadata', path: 'resume'}]},
    readJSON: async () => ({documentReviews: [reviewed('A'), reviewed('B')]}), base: partial.report, preflight});
  assert.equal(restored.valid, true, restored.errors.join(';'));
  assert.equal(restored.report.reviewCompletion.status, 'completed');
  assert.equal(restored.report.reviewCompletion.resumeRequired, false);
  assert.deepEqual(validateReviewCompletion(restored.report), []);
  assert.ok(validateReviewCompletion({...restored.report, pendingVerifications: [{id: 'PV-new'}]}).length);
  assert.equal(restored.report.findings.length, 0);
  const legacy = {...draft, reviewCompletion: {status: 'completed'}};
  applyReviewCompletion(legacy, {});
  assert.equal(legacy.reviewCompletion, undefined);
});

test('拒绝未知重复文档与空续做记录，不能伪造完成', () => {
  const report = {...base(), documentReviews: [reviewed('unknown'), reviewed('A'), reviewed('A'),
    {id: 'B', status: 'partial', note: '未读完'}]};
  const errors = applyReviewCompletion(report, preflight);
  assert.ok(errors.length >= 3);
  assert.equal(report.reviewCompletion.status, 'partial');
  assert.equal(report.reviewCompletion.documents[1].status, 'unreviewed');
});

test('工具伪影复核随报告保留证据链，不计入文档 findings', async () => {
  const sourceReview = {result: 'tool_artifact', observation: '原始 HTML 包含完整代码，转换后的占位符由工具生成', format: 'original_html', evidenceRefs: ['EVID-001']};
  const report = {...base(), documentReviews: [reviewed('A'), reviewed('B')],
    evidence: [{id: 'EVID-001', type: 'official_guide', source: 'https://developer.huawei.com/test', locator: '原始 HTML 的代码块', claim: '原始代码完整', version: null, capturedAt: '2026-11-12T00:00:00Z', sha256: 'a'.repeat(64)}],
    preflightChecks: [{id: 'PRE-1', status: 'excluded', reason: '转换伪影已核对', sourceReview}]};
  const result = await checkReviewReport({report, preflight: {...preflight, sourceReviewVersion: '1.0', preflightDispositionVersion: '1.0', preflightCandidates: [{id: 'PRE-1', type: 'conversion-artifact'}]}});
  assert.equal(result.valid, true, result.errors.join(';'));
  assert.deepEqual(result.report.sourceIntegrity.artifactReviews, [{candidateId: 'PRE-1', ...sourceReview}]);
  assert.equal(result.report.findings.length, 0);
  const markdown = renderMarkdown(result.report);
  assert.doesNotMatch(markdown, /原文与转换伪影复核|工具伪影，已排除/);
  assert.doesNotMatch(markdown, /原始 HTML 的代码块/);
});
