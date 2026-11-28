import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown } from '../engine/scripts/render-report.mjs';

function reportFixture() {
  return {
    verdict: { label: '证据不足', score: 80, summary: '关键权限待核。' }, integrationGate: 'insufficient_evidence',
    input: { value: '/internal/work/input', reviewedSources: 1 },
    sourceIntegrity: { status: 'verified', manifestUsed: true, warnings: [], items: [] },
    reviewScope: { missing: 1, documents: [{ title: '开发指南', url: 'https://example.test/guide', status: 'included' }, { title: 'API参考', url: 'https://example.test/api', status: 'missing' }] },
    dimensions: [], findings: [{ id: 'DOC-001', title: '接口名有误', dimension: 'technical_correctness', status: 'likely', severity: 'High', confidence: 'high', location: { source: 'https://example.test/guide', section: '初始化', quote: 'setUIContent()' }, claim: '应使用系统接口', evidenceRefs: ['EVID-001'], analysis: '接口名称与 API 不符。', impact: '可能编译失败。', recommendation: '核对接口名。' }],
    reviewCoverage: { total: 103, checked: 0, pending: 103, criticalPending: 1, items: [
      ...Array.from({ length: 100 }, (_, i) => ({ id: 'RC-N' + i, term: 'ordinaryCall' + i, status: 'pending', assessment: { priority: 'low' }, reason: '未记录', programCheck: { status: 'not_assessed' } })),
      { id: 'RC-KEY', term: 'permission.KEY', status: 'pending', modelStatus: 'pending', assessment: { priority: 'high' }, reason: '缺少权限依据' },
      { id: 'RC-DIFF', term: 'LocalStorage()', status: 'pending', modelStatus: 'verified', assessment: { priority: 'low' }, programCheck: { status: 'needs_evidence', messages: ['缺少独立版本'] } },
    ] },
    pendingVerifications: [{ id: 'PV-COVERAGE', priority: 'high', claim: '覆盖缺口', reason: '大段重复说明', requiredEvidence: 'LONG_CANDIDATE_LIST' }, { id: 'PV-001', priority: 'medium', claim: '独立待核事实', reason: '依据不足', requiredEvidence: 'SDK 声明' }],
    evidence: [{ id: 'EVID-001', source: 'https://example.test/guide', locator: '接口段', version: 'API 26', capturedAt: '2026-10-20' }, { id: 'EVID-UNUSED', source: 'https://example.test/unused', locator: '未引用证据' }],
  };
}

test('正文不展示核验覆盖摘要，独立待核与关键缺口保留，JSON 完整且不变', () => {
  const report = reportFixture(), before = structuredClone(report);
  const markdown = renderMarkdown(report);
  assert.doesNotMatch(markdown, /核验覆盖摘要|提取候选|候选统计|permission\.KEY|LocalStorage|ordinaryCall|LONG_CANDIDATE_LIST|EVID-UNUSED|\/internal\/work/);
  for (const value of ['关键覆盖缺口', '独立待核事实', 'SDK 声明', 'EVID-001', '[开发指南]', '未取得，未纳入审查']) assert.ok(markdown.includes(value), value);
  for (const field of ['验证方式', '发现日期', '官网修复状态', '状态记录日期', '状态 / 严重度 / 置信度', '位置', '原文', '被检验主张', '证据', '影响', '建议']) assert.ok(markdown.includes(field), field);
  assert.deepEqual(report, before);
});

test('普通覆盖缺口不重复生成待核表，无覆盖数据的历史待核项仍完整显示', () => {
  const report = reportFixture();
  report.reviewCoverage.criticalPending = 0;
  report.reviewScope.missing = 0;
  report.pendingVerifications = [report.pendingVerifications[0]];
  assert.doesNotMatch(renderMarkdown(report), /\| PV-COVERAGE \|/);
  delete report.reviewCoverage;
  assert.match(renderMarkdown(report), /LONG_CANDIDATE_LIST/);
});

test('叙述中的 bpta 使用来源标题，保留原文、代码、URL 和结构化源数据', async () => {
  const { documentDisplayText } = await import('../engine/scripts/render-report.mjs');
  const report = reportFixture();
  report.reviewScope.documents.push({ title: '桌面盯盘开发实践', url: 'https://developer.huawei.com/consumer/cn/doc/x/bpta-always-on-market-watch', status: 'included' });
  const input = 'bpta 与 BPTA 一致；`bpta` https://example.test/bpta-always-on-market-watch\n```ts\nconst bpta = 1;\n```';
  const output = documentDisplayText(input, report);
  assert.match(output, /《桌面盯盘开发实践》 与 《桌面盯盘开发实践》/);
  assert.ok(output.includes('`bpta` https://example.test/bpta-always-on-market-watch'));
  assert.ok(output.includes('const bpta = 1;'));
  report.findings[0].analysis = 'bpta 中接口名不一致';
  report.findings[0].location.quote = 'bpta 原文';
  const markdown = renderMarkdown(report);
  assert.ok(markdown.includes('《桌面盯盘开发实践》 中接口名不一致'));
  assert.ok(markdown.includes('原文：bpta 原文'));
  assert.equal(report.findings[0].analysis, 'bpta 中接口名不一致');
  assert.equal(documentDisplayText('bpta 中的示例', {}), '实践文档 中的示例');
});


test('Markdown隐藏完成、分组及伪影复核过程，JSON记录保持完整', () => {
  const report = reportFixture();
  report.reviewCompletion = {status: 'partial', reviewedDocuments: 1, totalDocuments: 2,
    missingDocumentCount: 0, unreviewedCandidates: ['INTERNAL-CANDIDATE'], pendingVerificationIds: [],
    conclusionLimit: 'INTERNAL-COMPLETION', documents: [], limitedStructureChecks: [], blockReasons: []};
  report.groupReview = {groups: [{id: 'INTERNAL-GROUP'}], candidateCount: 7,
    sdkStatus: 'verified', sdkReason: 'INTERNAL-SDK', sdkVerification: {verified: 1, pending: 0, notApplicable: 0}};
  report.sourceIntegrity.artifactReviews = [{candidateId: 'INTERNAL-ARTIFACT', result: 'tool_artifact',
    observation: 'INTERNAL-OBSERVATION', evidenceRefs: []}];
  const before = structuredClone(report);
  const markdown = renderMarkdown(report);
  assert.doesNotMatch(markdown, /审查完成状态|分组审查与独立复核|原文与转换伪影复核|INTERNAL-/);
  for (const heading of ['实际审查范围', '维度评分', 'Findings']) assert.ok(markdown.includes('## ' + heading));
  assert.ok(markdown.includes('独立待核事实'));
  assert.deepEqual(report, before);
});
