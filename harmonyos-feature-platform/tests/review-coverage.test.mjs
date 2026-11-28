import { STRUCTURE_CHECKS } from '../engine/scripts/lib/review-structure.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildReviewScope, buildReviewInventory, applyReviewCoverage } from '../lib/review-coverage.mjs';
import { snapshotReviewFeature } from '../engine/scripts/snapshot-review-feature.mjs';
import { prepareReview } from '../engine/scripts/prepare-review.mjs';
import { createTaskInput } from '../lib/task-input.mjs';
import { renderMarkdown } from '../engine/scripts/render-report.mjs';
import { reviewDocuments } from '../engine/scripts/lib/review-scope.mjs';

test('闪控窗审查范围包含闪控窗及闪控球开发指南', async () => {
  const feature = JSON.parse(await readFile(new URL('../engine/capabilities/float-view/scenarios.json', import.meta.url), 'utf8'));
  const documents = reviewDocuments(feature);
  for (const slug of ['float-view-guide', 'floatingball-guide']) {
    assert.ok(documents.some(doc => doc.role === 'guide' && doc.url ===
      'https://developer.huawei.com/consumer/cn/doc/doccenter-capabilities/' + slug));
  }
});

const documents = [
  { title: '实践', canonicalUrl: 'https://example.test/practice', contentMarkdown: '# 实践\ncontroller.setUIContent();' },
  { title: 'UX', canonicalUrl: 'https://example.test/ux', contentMarkdown: '# 模板\n支持动态布局、普通文本布局。' },
  { title: 'API', canonicalUrl: 'https://example.test/api', contentMarkdown: '# API\nsetUIContext();\n| STATIC | 静态布局 |' },
];
const emptyReport = () => ({ findings: [], evidence: [], pendingVerifications: [] });

test('未复核与已复核待核分别计数，关键未复核仍保留原门禁保护', () => {
  const inventory = { items: ['missing', 'pending', 'verified', 'insufficient'].map((id, index) => ({
    id, kind: 'api', term: index === 0 ? 'requestPermissionsFromUser()' : 'method()', occurrences: [],
  })) };
  const report = { ...emptyReport(), crossChecks: [
    { id: 'pending', status: 'pending', reason: '缺少 SDK 版本依据' },
    { id: 'verified', status: 'verified', focus: 'mechanism', reason: '核对官方机制说明', evidenceRefs: ['E1'] },
    { id: 'insufficient', status: 'verified', reason: '模型认为成立，但没有提交独立证据' },
  ], evidence: [{ id: 'E1', type: 'official_guide' }] };
  const coverage = applyReviewCoverage(report, inventory, { missing: 0 });
  assert.equal(coverage.unreviewed, 1);
  assert.equal(coverage.reviewedPending, 2);
  assert.equal(coverage.unresolved, 3);
  assert.equal(coverage.pending, 3);
  assert.equal(coverage.checked, 1);
  assert.equal(coverage.criticalPending, 1);
  assert.equal(coverage.items[0].status, 'unreviewed');
  assert.equal(coverage.items[1].status, 'pending');
  assert.equal(coverage.items[3].modelStatus, 'verified');
  assert.equal(coverage.items[3].programCheck.status, 'needs_evidence');
  assert.equal(report.pendingVerifications[0].priority, 'high');
  assert.match(report.pendingVerifications[0].reason, /未复核 1 项；已复核待核 2 项/);
});

test('跨实践、UX、API提取名称与枚举，未核验条目不被静默视为通过', () => {
  const inventory = buildReviewInventory(documents);
  for (const term of ['controller.setUIContent()', 'setUIContext()', '动态布局', '静态布局', 'STATIC'])
    assert.ok(inventory.items.some(item => item.term === term), term);
  const report = emptyReport();
  const scope = buildReviewScope({ reviewScope: 'provided' }, documents);
  const coverage = applyReviewCoverage(report, inventory, scope);
  assert.equal(coverage.pending, inventory.items.length);
  assert.equal(coverage.unreviewed, inventory.items.length);
  assert.equal(coverage.reviewedPending, 0);
  assert.ok(coverage.items.every(item => item.status === 'unreviewed' && item.modelStatus === 'unrecorded'));
  assert.equal(report.pendingVerifications[0].priority, 'medium');
  assert.match(report.pendingVerifications[0].requiredEvidence, /setUIContent/);
  applyReviewCoverage(report, inventory, scope);
  assert.equal(report.pendingVerifications.length, 1);
});

test('证据不足保留模型已核验判断并另列待核，补足后清除程序待核', () => {
  const inventory = buildReviewInventory([documents[0]]);
  const id = inventory.items[0].id;
  const report = emptyReport();
  report.crossChecks = [{ id, status: 'verified', reason: '核对过接口', evidenceRefs: ['EVID-001'] }];
  assert.equal(applyReviewCoverage(report, inventory, { missing: 0 }).items[0].programCheck.status, 'needs_evidence');
  assert.equal(report.crossChecks[0].status, 'verified');
  report.evidence = [{ id: 'EVID-001', type: 'official_api', version: null }];
  assert.equal(applyReviewCoverage(report, inventory, { missing: 0 }).pending, 1);
  report.evidence[0].version = '26.0.0';
  assert.equal(applyReviewCoverage(report, inventory, { missing: 0 }).pending, 0);
  report.crossChecks[0] = { id, status: 'mismatch', reason: '名称不一致', findingRefs: ['DOC-001'] };
  assert.equal(applyReviewCoverage(report, inventory, { missing: 0 }).pending, 1);
  report.findings = [{ id: 'DOC-001' }];
  assert.equal(applyReviewCoverage(report, inventory, { missing: 0 }).pending, 0);
  assert.equal(report.pendingVerifications.length, 0);
  assert.throws(() => applyReviewCoverage({ ...report, crossChecks: [{ id: 'invented', status: 'not_applicable', reason: '无关' }] }, inventory, { missing: 0 }), /未知/);
});

test('特性文档抓取按明确清单跨目录取件，失败文档保留缺口且不能通过换名覆盖', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'review-scope-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const requests = [];
  const result = await snapshotReviewFeature({ feature: 'float-view', sources: ['float-view-guide', 'market-watch-practice'], outputDirectory: path.join(root, 'snapshots'),
    fetcher: async url => {
      requests.push(url);
      if (url.endsWith('float-view-guide')) throw new Error('官网未响应');
      return { canonicalUrl: url, title: '实践', contentMarkdown: '# 实践\n\ncontroller.setUIContent();', contentText: '完整实践正文'.repeat(50), links: [], retrievedAt: '2026-10-20T00:00:00Z' };
    },
  });
  assert.equal(requests.length, 2);
  assert.equal(result.manifest.fetchFailures.length, 1);
  const preflight = await prepareReview(result.outputDirectory);
  assert.equal(preflight.documents.length, 1);
  const available = [
    { id: 'float-view-guide', title: '指南', url: requests[0] }, { id: 'market-watch-practice', title: '实践', url: requests[1] },
  ];
  const scope = buildReviewScope({ reviewScope: 'feature', reviewDocuments: available.map(item => item.id) }, preflight.documents, available, result.manifest);
  assert.equal(scope.missing, 1);
  assert.equal(scope.documents[0].status, 'missing');
  assert.equal(scope.documents[1].status, 'included');
  const report = emptyReport();
  applyReviewCoverage(report, { items: [] }, scope);
  assert.match(report.pendingVerifications[0].reason, /缺失文档 1 篇/);
  await assert.rejects(snapshotReviewFeature({ feature: 'float-view', sources: ['not-registered'], outputDirectory: path.join(root, 'bad') }), /有效/);
});

test('新建审查默认选特性文档，显式资料范围不扩大，客户端不能缩减全量文档', async () => {
  const feature = { id: 'demo', status: 'ready', scenarios: [], reviewDocuments: [{ id: 'guide' }, { id: 'practice' }] };
  const normalize = createTaskInput({ store: { read: () => ({ settings: {} }) }, capabilities: async () => ({ features: [feature] }) });
  const input = { name: '审查', goal: '检查文档', mode: 'review', feature: 'demo', model: 'p/model' };
  const automatic = await normalize(input);
  assert.equal(automatic.reviewScope, 'feature');
  assert.deepEqual(automatic.reviewDocuments, ['guide', 'practice']);
  assert.equal((await normalize({ ...input, reviewScope: 'provided' })).reviewScope, 'provided');
  for (const reviewDocuments of [['guide'], [], ['invented']])
    assert.deepEqual((await normalize({ ...input, reviewScope: 'feature', reviewDocuments })).reviewDocuments, ['guide', 'practice']);
  const supplemented=await normalize({...input,reviewScope:'feature',sourceType:'path',source:'/tmp/extra.md'});
  assert.equal(supplemented.reviewScope,'feature');
  assert.deepEqual(supplemented.reviewDocuments,['guide','practice']);
  assert.equal(supplemented.source,'/tmp/extra.md');
  assert.equal((await normalize({...input,sourceType:'url',source:'https://developer.huawei.com/consumer/cn/doc/guide'})).reviewScope,'feature');
  await assert.rejects(normalize({...input,sourceType:'url',source:'https://example.com/guide'}),/官网/);
  await assert.rejects(normalize({...input,sourceType:'upload'}),/上传/);
});

test('报告显示实际范围与程序待核，一般覆盖缺口不升级门禁', async t => {
  const { mkdir, writeFile, readFile } = await import('node:fs/promises');
  const { validateStage } = await import('../lib/workflow.mjs');
  const { DIMENSIONS } = await import('../engine/scripts/validate-report.mjs');
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const root = await mkdtemp(path.join(os.tmpdir(), 'review-coverage-workflow-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'run');
  await mkdir(path.join(workspace, 'work'), { recursive: true });
  const input = path.join(workspace, 'input.md');
  await writeFile(input, '# 示例\n\ncontroller.setUIContent();\n');
  const engineRoot = path.resolve('engine');
  const previous = {};
  const base = { task: { mode: 'review', feature: 'float-view', scenarios: [], reviewScope: 'provided' },
    workspace, delivery: workspace, engineRoot, sourcePath: input, previous,
    runScript: async (name, args) => promisify(execFile)(process.execPath, [path.join(engineRoot, 'scripts', name), ...args], { cwd: workspace }),
  };
  previous.prepare = (await validateStage({ ...base, stage: { id: 'prepare' }, data: { featureId: 'float-view', inputPath: input } })).data;
  const preflight = JSON.parse(await readFile(previous.prepare.preflightPath, 'utf8'));
  const report = { reviewVersion: '1.1', mode: 'document-review', input: preflight.input, sourceIntegrity: preflight.sourceIntegrity,
    structureReview: { version: '1.1', scope: '测试输入，不声明真实模型审查结果', checks: STRUCTURE_CHECKS.map(([id]) => ({ id, status: 'limited', note: '流程测试未运行模型语义审查' })) },
    verdict: { label: '合格', score: 100, summary: '测试草稿，尚未逐项核验接口名称。' }, integrationGate: 'pass',
    dimensions: DIMENSIONS.map(([id, name, weight]) => ({ id, name, weight, score: 100, notes: '测试评分' })),
    findings: [], evidence: [], pendingVerifications: [],
  };
  const draft = path.join(workspace, 'draft.json');
  await writeFile(draft, JSON.stringify(report));
  previous.quality = (await validateStage({ ...base, stage: { id: 'quality' }, data: { draftPath: draft } })).data;
  const manifest = path.join(workspace, 'parts.json');
  await writeFile(manifest, JSON.stringify({ replace: ['pendingVerifications'], parts: [] }));
  const direct = await validateStage({ ...base, stage: { id: 'evidence' }, data: { reportPath: draft } });
  await assert.rejects(validateStage({...base,stage:{id:'evidence'},data:{reportPath:draft,partsPath:manifest}}),/之一/);
  const directReport = JSON.parse(await readFile(direct.data.reportPath,'utf8'));
  const result = await validateStage({ ...base, stage: { id: 'evidence' }, data: { partsPath: manifest } });
  const assembled = JSON.parse(await readFile(result.data.reportPath, 'utf8'));
  assert.deepEqual(directReport,assembled,'直接提交与分片执行相同覆盖、证据、预检与最终报告校验');
  assert.equal(assembled.integrationGate, 'pass');
  assert.equal(assembled.verdict.label, '合格');
  assert.equal(assembled.pendingVerifications.at(-1).id, 'PV-COVERAGE');
  assert.equal(result.data.coverageSummary.pending, 1);
  const { stdout } = await promisify(execFile)(process.execPath, [path.join(engineRoot, 'scripts/precheck-review-report.mjs'),
    '--manifest', manifest, '--base', draft, '--inventory', previous.prepare.inventoryPath,
    '--scope', previous.prepare.reviewScopePath, '--preflight', previous.prepare.preflightPath], { cwd: workspace });
  const precheck = JSON.parse(stdout);
  assert.equal(precheck.valid, true);
  assert.deepEqual(precheck.coverageSummary, result.data.coverageSummary);
  const directCheck=await promisify(execFile)(process.execPath,[path.join(engineRoot,'scripts/precheck-review-report.mjs'),
    '--report',draft,'--inventory',previous.prepare.inventoryPath,'--scope',previous.prepare.reviewScopePath,
    '--preflight',previous.prepare.preflightPath],{cwd:workspace});
  assert.deepEqual(JSON.parse(directCheck.stdout),precheck);
  await assert.rejects(promisify(execFile)(process.execPath, [path.join(engineRoot, 'scripts/precheck-review-report.mjs'),
    '--manifest', path.join(engineRoot, 'SKILL.md')], { cwd: workspace }), error => /超出任务工作区/.test(error.stdout));
  const markdown = renderMarkdown(assembled);
  assert.match(markdown, /实际审查范围/);
  assert.doesNotMatch(markdown, /controller.setUIContent/);
  assert.doesNotMatch(markdown, /核验覆盖摘要|提取候选/);
  assert.match(markdown, /无关键或独立待确认事项/);
});

test('RC-0159 回归：目标文档版本不能替代独立版本，模型原判保留且不使执行失败', () => {
  const inventory = { items: [{ id: 'RC-0159', kind: 'api', term: 'LocalStorage()', occurrences: [{ quote: 'let storageUpdateByMsg = new LocalStorage();' }] }] };
  const report = { ...emptyReport(), findings: [{ id: 'DOC-014' }],
    evidence: [{ id: 'EVID-037', type: 'official_guide', version: null }, { id: 'EVID-038', type: 'target', version: 'API 23+' }],
    crossChecks: [{ id: 'RC-0159', status: 'verified', reason: '卡片数据机制与实践一致', evidenceRefs: ['EVID-037', 'EVID-038'], findingRefs: ['DOC-014'] }],
    pendingVerifications: [{ id: 'PV-001', priority: 'high', reason: '既有待核' }] };
  const original = structuredClone(report.crossChecks);
  const coverage = applyReviewCoverage(report, inventory, { missing: 0 });
  assert.deepEqual(report.crossChecks, original);
  assert.deepEqual(coverage.items[0].modelAssessment, original[0]);
  assert.equal(coverage.items[0].status, 'pending');
  assert.equal(coverage.unreviewed, 0);
  assert.equal(coverage.reviewedPending, 1);
  assert.equal(coverage.items[0].assessment.priority, 'low');
  assert.equal(coverage.criticalPending, 0);
  assert.equal(report.pendingVerifications[0].priority, 'high');
  assert.equal(report.pendingVerifications[1].priority, 'medium');
  report.crossChecks[0].focus = 'mechanism';
  assert.equal(applyReviewCoverage(report, inventory, { missing: 0 }).pending, 0);
  assert.equal(report.reviewCoverage.items[0].programCheck.version, 'not_required_for_focus');
});

test('权限及强制前置条件的关键缺口影响门禁；结构错误一次汇总', () => {
  const inventory = buildReviewInventory([{ contentMarkdown: 'requestPermissionsFromUser();\ncontroller.setUIContent();', sourcePath: 'test' }]);
  const report = emptyReport();
  assert.equal(applyReviewCoverage(report, inventory, { missing: 0 }).criticalPending, 1);
  assert.equal(report.pendingVerifications[0].priority, 'high');
  report.crossChecks = [{ id: inventory.items[0].id, status: 'bad' }, { id: 'invented' }];
  assert.throws(() => applyReviewCoverage(report, inventory, { missing: 0 }), error => error.diagnostics.length === 2);
});
