import test from 'node:test';
import assert from 'node:assert/strict';
import { semanticPreflight } from '../engine/scripts/lib/review-semantic-candidates.mjs';
import { parseMarkdown } from '../engine/scripts/lib/document-parser.mjs';
import { applyReviewCoverage } from '../lib/review-coverage.mjs';
import { checkPreflightDispositions } from '../engine/scripts/lib/review-preflight-checks.mjs';
const doc = (sourcePath, content) => ({ sourcePath, ...parseMarkdown(content) });
const locate = (d, line, quote) => ({ source: d.sourcePath, line, quote });

test('实际漏检模式生成可定位候选，正确图号和合法单位不误报', () => {
  const docs = [doc('practice', '# 实践\n互动卡片支持两种触发方式：\n```ts\nText().fontSize(\'21.55f\').fontFamily(\'HarmonyOS Scans SC\');\nconst config = { "uiSyntax": "arkts", "window": {}, "colorMode": "auto" };\npostCardAction({ message: \'requestOverflow\' });\n```'),
    doc('guide', '# 指南\n调用 getFormRect 获取卡片在窗口中的位置信息。\n定时定点刷新可触发动效。\n图5 摇一摇触发时序图\n图6 动效区域说明\n图6中E点合法。\n```ts\nText().fontSize(\'21.55fp\');\nif (shortMessage === \'requestOverFlow\') {}\n// Text().fontSize(\'2f\');\n```')];
  const candidates = semanticPreflight(docs, locate);
  for (const type of ['example-length-unit', 'example-font-name', 'configuration-field-contract', 'cross-document-assertion', 'message-literal-case', 'return-coordinate-contract'])
    assert.ok(candidates.some(c => c.type === type), type);
  assert.equal(candidates.filter(c => c.type === 'example-length-unit').length, 1);
  assert.equal(candidates.filter(c => c.type === 'figure-reference').length, 0);
  const unit = candidates.find(c => c.type === 'example-length-unit');
  assert.equal(unit.locations[0].line, 4);
  assert.ok(candidates.find(c => c.type === 'cross-document-assertion').locations.some(l => l.source === 'guide'));
  assert.ok(semanticPreflight([doc('bad', '图5 时序图\n图5中E点的坐标。')], locate).some(c => c.type === 'figure-reference'));
});

test('通用接口排除不等于已核验，缺少示例检查则保留待核', () => {
  const inventory = { items: [{ id: 'R1', kind: 'api', term: 'fontSize()', occurrences: [] }, { id: 'R2', kind: 'api', term: 'helper()', occurrences: [] }] };
  const report = { findings: [], evidence: [], pendingVerifications: [], crossChecks: [
    { id: 'R1', status: 'not_applicable', reason: '通用组件属性，非特性接口' },
    { id: 'R2', status: 'not_applicable', reason: '局部函数定义，签名不需外部取证' },
  ] };
  let c = applyReviewCoverage(report, inventory, { missing: 0 });
  assert.equal(c.checked, 0); assert.equal(c.excluded, 1); assert.equal(c.reviewedPending, 1);
  report.crossChecks[0].exampleReview = '检查字号字符串 21.55fp，单位与已核对参考一致';
  c = applyReviewCoverage(report, inventory, { missing: 0 });
  assert.equal(c.excluded, 2); assert.equal(c.checked, 0); assert.equal(c.assessed, 2);
});

test('语义候选不能只用无关理由排除', () => {
  const preflight = { preflightCandidates: [{ id: 'P1', details: { requiresExampleReview: true } }] };
  const report = { preflightChecks: [{ id: 'P1', status: 'excluded', reason: '通用接口无关' }] };
  assert.ok(checkPreflightDispositions(report, preflight).errors.some(e => e.includes('exampleReview')));
  report.preflightChecks[0].exampleReview = '工程注册了此自定义字体，名称与注册处一致';
  assert.deepEqual(checkPreflightDispositions(report, preflight).errors, []);
});
