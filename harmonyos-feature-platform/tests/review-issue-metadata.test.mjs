import test from 'node:test';
import assert from 'node:assert/strict';
import { registerReviewIssues, reviewDate, reviewIssueRecordLines } from '../engine/scripts/lib/review-issue-metadata.mjs';
import { validateIssueRecord } from '../engine/scripts/lib/issue-record.mjs';

test('按上海日期登记两项日期及初始未修复状态，保留模型分类和技术结论', () => {
  assert.equal(reviewDate(new Date('2026-10-19T16:01:00Z')), '2026-10-20');
  const report = { findings: [{ status: 'editorial', severity: 'Low', confidence: 'certain', issue: { dimension: '规范性', discoveredAt: '2025-01-01', officialFix: { status: '未核实' } } }] };
  assert.deepEqual(registerReviewIssues(report, '2026-10-20'), []);
  const finding = report.findings[0];
  assert.equal(finding.issue.discoveredAt, '2026-10-20');
  assert.equal(finding.issue.officialFix.recordedAt, '2026-10-20');
  assert.equal(finding.issue.officialFix.status, '未修复');
  assert.equal(finding.issue.dimension, '规范性');
  assert.equal(finding.status, 'editorial');
  assert.equal(finding.severity, 'Low');
  assert.equal(finding.confidence, 'certain');
  assert.deepEqual(validateIssueRecord(finding.issue), []);
  assert.deepEqual(reviewIssueRecordLines(finding.issue, report.reviewDate), ['- 发现日期：2026-10-20', '- 官网修复状态：未修复', '- 状态记录日期：2026-10-20', '- 维度：规范性']);
});

test('缺失模型维度时明确反馈，不根据九维或严重度猜分类', () => {
  const report = { findings: [{ dimension: 'links_resources', severity: 'Low' }] };
  const errors = registerReviewIssues(report);
  assert.match(errors[0], /必须由模型判断/);
  assert.equal(report.findings[0].issue.dimension, undefined);
  assert.ok(validateIssueRecord({ officialFix: { status: '已修复', recordType: 'initial_review', recordedAt: '2026-10-20', basis: 'test' } }).length);
});
