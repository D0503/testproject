import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPreflightDispositions } from '../engine/scripts/lib/review-preflight-checks.mjs';
import { checkReviewReport } from '../engine/scripts/lib/review-report-check.mjs';
import { DIMENSIONS } from '../engine/scripts/validate-report.mjs';
import { renderMarkdown } from '../engine/scripts/render-report.mjs';

const preflight = { preflightDispositionVersion: '1.0', sourceIntegrity: { status: 'verified', manifestUsed: false, items: [], warnings: [] },
  preflightCandidates: ['PRE-001', 'PRE-002', 'PRE-003', 'PRE-004'].map(id => ({ id })) };
const records = [
  { id: 'PRE-001', status: 'confirmed', reason: '方法和父级实际差四个空格', findingRefs: ['DOC-001'] },
  { id: 'PRE-002', status: 'confirmed', reason: '同一示例另一处相同步长问题，合并记录', findingRefs: ['DOC-001'] },
  { id: 'PRE-003', status: 'pending', reason: '无法排除网页抓取失真', pendingRefs: ['PV-001'] },
  { id: 'PRE-004', status: 'excluded', reason: '属于参数续行的有意对齐' },
];

test('同类候选合并一个问题，待核关联报告，排除仅留内部记录', () => {
  const report = { findings: [{ id: 'DOC-001' }], pendingVerifications: [{ id: 'PV-001' }], preflightChecks: records };
  assert.deepEqual(checkPreflightDispositions(report, preflight).errors, []);
  assert.ok(checkPreflightDispositions({ ...report, preflightChecks: records.slice(0, 3) }, preflight).errors.some(e => e.includes('PRE-004')));
});

test('拒绝未知和重复候选、无理由、无有效问题或待核引用', () => {
  for (const record of [
    { id: 'PRE-001', status: 'confirmed', reason: '已确认' },
    { id: 'PRE-001', status: 'pending', reason: '待核', pendingRefs: ['invented'] },
    { id: 'PRE-001', status: 'excluded', reason: '' },
    { id: 'invented', status: 'excluded', reason: '无关' },
    null,
  ]) assert.ok(checkPreflightDispositions({ preflightChecks: [record] }, preflight).errors.length);
  assert.ok(checkPreflightDispositions({ preflightChecks: [records[3], records[3]] }, preflight).errors.some(e => e.includes('重复')));
  assert.ok(checkPreflightDispositions({ findings: [{ id: 'DOC-001' }], preflightChecks: [
    { id: 'PRE-004', status: 'excluded', reason: '应排除', findingRefs: ['DOC-001'] },
  ] }, preflight).errors.some(e => e.includes('仅留内部')));
});

test('同规则低风险格式排除可合并，平台展开并保留逐项覆盖', () => {
  const candidates=['PRE-001','PRE-002'].map(id=>({id,type:'code-formatting-anomaly',details:{ruleId:'extra-whitespace'}}));
  const grouped={ids:['PRE-001','PRE-002'],status:'excluded',reason:'均为该表格参数的有意对齐，原网页确认一致'};
  const result=checkPreflightDispositions({preflightChecks:[grouped]},{preflightCandidates:candidates});
  assert.deepEqual(result.errors,[]);
  assert.deepEqual(result.records,candidates.map(({id})=>({id,status:'excluded',reason:grouped.reason})));
  for(const checks of [
    [grouped,{id:'PRE-001',status:'excluded',reason:'重复'}],
    [{...grouped,ids:['PRE-001','unknown']}],
    [{...grouped,ids:['PRE-001']}],
    [{...grouped,reason:''}],
    [{...grouped,status:'confirmed',findingRefs:['DOC-001']}],
  ]) assert.ok(checkPreflightDispositions({findings:[{id:'DOC-001'}],preflightChecks:checks},{preflightCandidates:candidates}).errors.length);
  for(const change of [
    {type:'argument-only-version-guard'},
    {priority:'high'},
    {details:{ruleId:'extra-whitespace',requiresExampleReview:true}},
    {details:{ruleId:'indentation-step'}},
  ]) assert.ok(checkPreflightDispositions({preflightChecks:[grouped]},
    {preflightCandidates:[candidates[0],{...candidates[1],...change}]}).errors.length);
});

test('正式报告不带排除台账，内部反馈保留依据；待核内容留在报告', async () => {
  const base = { reviewVersion: '1.1', mode: 'document-review', input: { kind: 'file', value: '/fixture.md', reviewedSources: 1 },
    verdict: { label: '合格', score: 100, summary: '无已确认技术问题，保留规范性待核' },
    dimensions: DIMENSIONS.map(([id, name, weight]) => ({ id, name, weight, score: 100, notes: '测试' })),
    findings: [], evidence: [], pendingVerifications: [{ id: 'PV-001', priority: 'medium', claim: '缩进步长待核',
      reason: '待排除抓取影响', requiredEvidence: '原始代码空格' }] };
  const checks = [records[2], records[3]];
  const smallPreflight = { ...preflight, preflightCandidates: preflight.preflightCandidates.slice(2) };
  const result = await checkReviewReport({ manifest: { parts: [{ kind: 'preflightChecks', path: 'checks' }] },
    readJSON: async () => checks, base, preflight: smallPreflight });
  assert.equal(result.valid, true, result.errors.join('; '));
  const direct=await checkReviewReport({report:{...base,preflightChecks:checks},
    base:{...base,findings:[{id:'stale'}],pendingVerifications:[{id:'resolved'}]},preflight:smallPreflight});
  assert.deepEqual(direct,result,'完整报告不合并旧集合，但执行同一套证据和预检处置校验');
  assert.equal(Object.hasOwn(result.report, 'preflightChecks'), false);
  assert.deepEqual(result.preflightDispositions, checks);
  assert.equal(result.report.pendingVerifications[0].id, 'PV-001');
  assert.match(renderMarkdown(result.report), /缩进步长待核/);
  assert.doesNotMatch(renderMarkdown(result.report), /参数续行的有意对齐|PRE-004/);
  const omitted = await checkReviewReport({ manifest: { parts: [] }, readJSON: async () => null, base, preflight: smallPreflight });
  assert.equal(omitted.valid, false);
  assert.ok(omitted.errors.some(e => e.includes('PRE-003 尚未复核')));
  const directOmitted=await checkReviewReport({report:base,preflight:smallPreflight});
  assert.equal(directOmitted.valid,false);
  assert.ok(directOmitted.errors.some(e=>e.includes('PRE-003 尚未复核')));
  const wrongScope=await checkReviewReport({report:{...base,preflightChecks:checks},
    preflight:{...smallPreflight,input:{reviewedSources:2}}});
  assert.ok(wrongScope.errors.includes('报告审查范围与预检不一致'));
  const groupedPreflight={...preflight,preflightCandidates:['PRE-003','PRE-004'].map(id=>({id,type:'punctuation-spacing',details:{ruleId:'spacing'}}))};
  const groupedChecks=[{ids:['PRE-003','PRE-004'],status:'excluded',reason:'两处均为原文保留的英文代码字面量'}];
  const grouped=await checkReviewReport({report:{...base,preflightChecks:groupedChecks},preflight:groupedPreflight});
  const parts=await checkReviewReport({manifest:{parts:[{kind:'preflightChecks',path:'grouped'}]},readJSON:async()=>groupedChecks,base,preflight:groupedPreflight});
  assert.equal(grouped.valid,true,grouped.errors.join('; '));
  assert.deepEqual(grouped,parts);
  assert.equal(grouped.preflightDispositions.length,2);
  assert.equal(Object.hasOwn(grouped.report,'preflightChecks'),false);
});
