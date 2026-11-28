import test from 'node:test';
import assert from 'node:assert/strict';
import { STRUCTURE_CHECKS, LEGACY_STRUCTURE_CHECKS, validateStructureReview } from '../engine/scripts/lib/review-structure.mjs';
import { assembleReport } from '../engine/scripts/lib/report-parts.mjs';
import { validateReport } from '../engine/scripts/validate-report.mjs';
import { renderMarkdown } from '../engine/scripts/render-report.mjs';
import { reviewSystemInstructions } from '../lib/review-agent.mjs';

const summary = () => ({ version: '1.1', scope: '本次指南与实践', checks: STRUCTURE_CHECKS.map(([id]) => ({ id, status: 'checked', note: '已随文检查适用范围' })) });
const report = () => ({ structureReview: summary(), findings: [], pendingVerifications: [] });

test('三类随文规则注入同一审查，包含资源边界和误报边界', () => {
  const prompt = reviewSystemInstructions(new URL('../engine', import.meta.url).pathname);
  for (const [id] of STRUCTURE_CHECKS) assert.ok(prompt.includes(id), id);
  for (const text of ['不增加阶段、Agent 或模型调用', '不强制套用统一模板', '每条问题须提供对照位置', '差异为何不合理']) assert.ok(prompt.includes(text), text);
});

test('历史报告允许无摘要，新摘要检查遗漏、重复、状态和引用', () => {
  assert.deepEqual(validateStructureReview({}), []);
  const data = report();
  assert.deepEqual(validateStructureReview(data), []);
  data.structureReview.checks.pop();
  assert.match(validateStructureReview(data).join(), /缺少 information_summary/);
  data.structureReview.checks.push(data.structureReview.checks[0]);
  assert.match(validateStructureReview(data).join(), /重复 ID/);
  const invalid = report();
  invalid.structureReview.checks[0] = { id: 'content_roles', status: 'pass', note: '', findingRefs: ['DOC-404'] };
  assert.match(validateStructureReview(invalid).join(), /合法状态/);
  assert.match(validateStructureReview(invalid).join(), /引用无效/);
  assert.ok(validateReport(invalid).errors.some(error => error.includes('structureReview')));
  for (const value of [null, [], 'bad', { version: '2.0' }]) assert.ok(validateStructureReview({ structureReview: value }).length);
});

test('增量分片复用摘要，变化时整体替换并校验问题与待核引用', async () => {
  const base = report();
  const replacement = summary();
  replacement.checks[0] = { id: 'content_roles', status: 'limited', note: '引用页未取得', findingRefs: ['DOC-001'], pendingRefs: ['PV-001'] };
  const updated = await assembleReport({ parts: [{ kind: 'metadata', path: '/meta' }] }, async () => ({ structureReview: replacement }), { ...base, findings: [{ id: 'DOC-001' }], pendingVerifications: [{ id: 'PV-001' }] });
  assert.deepEqual(validateStructureReview(updated), []);
  assert.equal(base.structureReview.checks[0].status, 'checked');
  const unchanged = await assembleReport({ parts: [] }, async () => {}, base);
  assert.deepEqual(unchanged.structureReview, base.structureReview);
});

test('报告渲染三类短摘要，转义表格并保留历史报告呈现', () => {
  const data = { ...report(), verdict: { label: '合格', summary: '完成' }, input: { reviewedSources: 2 }, sourceIntegrity: { warnings: [], items: [] }, dimensions: [], evidence: [] };
  data.structureReview.checks[0].note = '内容已覆盖 | 引用可定位';
  const before = structuredClone(data);
  const markdown = renderMarkdown(data);
  for (const [, label] of STRUCTURE_CHECKS) assert.ok(markdown.includes(label), label);
  assert.ok(markdown.includes('内容已覆盖 \\| 引用可定位'));
  assert.match(markdown, /已检查不表示无问题/);
  assert.deepEqual(data, before);
  delete data.structureReview;
  assert.doesNotMatch(renderMarkdown(data), /## 文档框架与结构审查/);
});


test('新预检防止摘要整体遗漏，旧预检不追加要求', async () => {
  const { checkReviewReport } = await import('../engine/scripts/lib/review-report-check.mjs');
  const args = { manifest: { parts: [] }, readJSON: async () => {}, base: {} };
  const current = await checkReviewReport({ ...args, preflight: { structureReviewVersion: '1.1' } });
  assert.ok(current.errors.some(error => error.includes('不得整体遗漏')));
  const legacy = await checkReviewReport(args);
  assert.ok(!legacy.errors.some(error => error.includes('不得整体遗漏')));
});


test('历史十类摘要仍可校验，新预检拒绝用旧摘要替代', async () => {
  const legacy = { version: '1.0', scope: '历史范围', checks: LEGACY_STRUCTURE_CHECKS.map(([id]) => ({ id, status: 'checked', note: '历史记录' })) };
  assert.deepEqual(validateStructureReview({ structureReview: legacy }), []);
  const { checkReviewReport } = await import('../engine/scripts/lib/review-report-check.mjs');
  const result = await checkReviewReport({ manifest: { parts: [] }, readJSON: async () => {}, base: { structureReview: legacy }, preflight: { structureReviewVersion: '1.1' } });
  assert.ok(result.errors.some(error => error.includes('使用三类结构检查')));
});
