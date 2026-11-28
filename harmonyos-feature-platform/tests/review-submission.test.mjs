import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {assembleReviewRecords, normalizeReviewReport} from '../engine/scripts/lib/review-submission.mjs';
import {checkReviewReport} from '../engine/scripts/lib/review-report-check.mjs';
import {DIMENSIONS} from '../engine/scripts/validate-report.mjs';
import {validateStage} from '../lib/workflow.mjs';
import {STRUCTURE_CHECKS} from '../engine/scripts/lib/review-structure.mjs';
import {checkPreflightDispositions} from '../engine/scripts/lib/review-preflight-checks.mjs';

const execute = promisify(execFile);
const engineRoot = path.resolve('engine');
const preflight = {reviewSubmissionVersion: '1.0', input: {kind: 'file', value: '/input.md', reviewedSources: 1},
  sourceIntegrity: {status: 'verified', manifestUsed: false, items: [], warnings: []}};
const journal = records => records.map(record => JSON.stringify(record)).join('\n');
const dimensions = DIMENSIONS.map(([id]) => ({id, score: 80, notes: '实际评分依据'}));

test('平台组装按 ID 增量更新和删除，保留旧发现证据，不要求整份集合替换', () => {
  const base = {findings: [{id: 'DOC-001', claim: '原结论'}], evidence: [{id: 'EVID-001'}], pendingVerifications: [{id: 'PV-001'}, {id: 'PV-002'}]};
  const report = assembleReviewRecords(journal([
    {kind: 'findings', value: {id: 'DOC-001', claim: '据新证据更新'}},
    {kind: 'findings', value: {id: 'DOC-002', claim: '新增候选'}},
    {kind: 'remove', collection: 'pendingVerifications', id: 'PV-002'},
  ]), base);
  assert.equal(report.findings.length, 2);
  assert.equal(report.findings[0].claim, '据新证据更新');
  assert.deepEqual(report.pendingVerifications, [{id: 'PV-001'}]);
  assert.deepEqual(report.evidence, base.evidence);
  assert.equal(base.findings[0].claim, '原结论');
  assert.equal(base.pendingVerifications.length, 2);
});

test('只自动处理机械字段，不编造评分、证据或技术结论；错误定位到具体行', () => {
  const input = {dimensions: dimensions.toReversed().map(item => ({...item, name: '模型误写', weight: 1})), verdict: {score: 2, summary: '实际结论'},
    findings: [], evidence: [], pendingVerifications: []};
  const normalized = normalizeReviewReport(input, preflight);
  assert.equal(normalized.verdict.score, 80);
  assert.equal(normalized.dimensions[0].name, DIMENSIONS[0][1]);
  assert.deepEqual(normalized.input, preflight.input);
  assert.equal(normalized.verdict.summary, '实际结论');
  assert.equal(input.verdict.score, 2);
  const unknown = normalizeReviewReport({...input, dimensions: dimensions.map((item, index) => ({...item, score: index ? 80 : null}))}, preflight);
  assert.equal(unknown.verdict.score, null);
  assert.throws(() => normalizeReviewReport({...input, dimensions: [{id: 'invented', score: 100}]}, preflight), /未知维度/);
  assert.throws(() => assembleReviewRecords('{}\nnot JSON'), /第 1 行 kind/);
  assert.throws(() => assembleReviewRecords(journal([{kind: 'metadata', value: {verdict: {summary: '保留'}}}]) + '\nnot JSON'), /第 2 行/);
  assert.throws(() => assembleReviewRecords('{"kind":"metadata","value":{"__proto__":{}}}'), /特殊字段/);
  assert.throws(() => assembleReviewRecords(journal([{kind: 'metadata', value: {findings: []}}])), /不得包含集合/);
});

test('批量预检排除保持 ids 原形并按集合更新、撤回；同规则与低风险校验不能绕过', () => {
  const batch = {ids: ['PRE-001', 'PRE-002'], status: 'excluded', reason: '两处为同一规则的合法示例文本'};
  const report = assembleReviewRecords(journal([
    {kind: 'findings', value: {id: 'DOC-001', claim: '保留已有候选'}},
    {kind: 'preflightChecks', value: batch},
    {kind: 'preflightChecks', value: {...batch, ids: [...batch.ids].reverse(), reason: '补充逐处适用依据'}},
  ]));
  assert.equal(report.preflightChecks.length, 1);
  assert.equal(report.preflightChecks[0].id, undefined, '不能提前展开而绕过合并排除门禁');
  const selected = {preflightCandidates: batch.ids.map(id => ({id, type: 'punctuation-spacing', priority: 'low', details: {ruleId: 'R1'}}))};
  assert.deepEqual(checkPreflightDispositions(report, selected).errors, []);
  selected.preflightCandidates[1].details.ruleId = 'R2';
  assert.ok(checkPreflightDispositions(report, selected).errors.some(error => error.includes('同类同规则')));
  selected.preflightCandidates[1].details.ruleId = 'R1';
  selected.preflightCandidates[1].priority = 'high';
  assert.ok(checkPreflightDispositions(report, selected).errors.some(error => error.includes('不可合并')));
  const updated = assembleReviewRecords(journal([
    {kind: 'remove', collection: 'preflightChecks', ids: batch.ids},
    {kind: 'preflightChecks', value: {id: 'PRE-001', status: 'excluded', reason: '单项依据'}},
  ]), report);
  assert.equal(updated.preflightChecks.length, 1);
  assert.equal(updated.preflightChecks[0].id, 'PRE-001');
  assert.deepEqual(updated.findings, report.findings);
  for (const value of [{ids: []}, {ids: ['PRE-001']}, {ids: ['PRE-001', 'PRE-001']}, {...batch, id: 'PRE-001'}])
    assert.throws(() => assembleReviewRecords(journal([{kind: 'preflightChecks', value}])), /第 1 行 preflightChecks/);
  assert.throws(() => assembleReviewRecords(journal([{kind: 'findings', value: batch}])), /缺少有效对象和 id/);
});

test('超过旧 64KB 限制的记录由平台组装校验，无需模型手工分片', async () => {
  const records = [{kind: 'metadata', value: {verdict: {summary: '逐项证据已保存'}}}, ...dimensions.map(value => ({kind: 'dimensions', value}))];
  for (let index = 0; index < 400; index++) records.push({kind: 'evidence', value: {id: `EVID-${String(index).padStart(3, '0')}`, type: 'internal', source: '/input.md',
    locator: 'line ' + index, claim: '用于固定原文与核验范围。'.repeat(10), version: null, sha256: null, capturedAt: null}});
  const recordsText = journal(records);
  assert.ok(Buffer.byteLength(recordsText) > 64 * 1024);
  const result = await checkReviewReport({records: recordsText, preflight});
  assert.equal(result.valid, true, result.errors.join(';'));
  assert.equal(result.report.evidence.length, 400);
  assert.equal(result.report.verdict.score, 80);
});

test('真实工作流和可选自检接收记录，证据阶段继承草稿并仅删除已解决待核', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'review-record-workflow-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const workspace = path.join(root, 'workspace'), delivery = path.join(root, 'delivery');
  await mkdir(workspace); await mkdir(delivery);
  const prepared = {...preflight, structureReviewVersion: '1.1'};
  const preflightPath = path.join(workspace, 'preflight.json');
  await writeFile(preflightPath, JSON.stringify(prepared));
  const previous = {prepare: {preflightPath}};
  const recordsPath = path.join(workspace, 'quality.jsonl');
  await writeFile(recordsPath, journal([
    {kind: 'metadata', value: {verdict: {summary: '语义摘要不由平台改写'}, structureReview: {version: '1.1', scope: '已读输入', checks: STRUCTURE_CHECKS.map(([id]) => ({id, status: 'checked', note: '已比较'}))}}},
    ...dimensions.map(value => ({kind: 'dimensions', value})),
    {kind: 'pendingVerifications', value: {id: 'PV-002', claim: '外部事实待核', reason: '缺少依据', requiredEvidence: '官方原文', priority: 'medium'}},
  ]));
  const common = {task: {mode: 'review'}, previous, engineRoot, workspace, delivery};
  const quality = await validateStage({...common, stage: {id: 'quality'}, data: {recordsPath}});
  previous.quality = quality.data;
  assert.ok(quality.outputs.some(item => item.path.endsWith('/quality.jsonl') && /^[a-f0-9]{64}$/.test(item.sha256)), '原始记录须进入只读检查点');
  const resumePath = path.join(workspace, 'evidence.jsonl');
  await writeFile(resumePath, journal([{kind: 'remove', collection: 'pendingVerifications', id: 'PV-002'}]));
  const result = await validateStage({...common, stage: {id: 'evidence'}, data: {recordsPath: resumePath}});
  const report = JSON.parse(await readFile(result.data.reportPath, 'utf8'));
  assert.equal(report.verdict.summary, '语义摘要不由平台改写');
  assert.equal(report.verdict.score, 80);
  assert.deepEqual(report.pendingVerifications, []);
  const cli = await execute(process.execPath, [path.join(engineRoot, 'scripts/precheck-review-report.mjs'), '--records', resumePath,
    '--base', previous.quality.draftPath, '--preflight', preflightPath], {cwd: workspace});
  assert.equal(JSON.parse(cli.stdout).valid, true);
});
