import { STRUCTURE_CHECKS } from '../engine/scripts/lib/review-structure.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { validateStage, checkCheckpoint, checkpointOutputs, assertStageResult, stagePrompt } from '../lib/workflow.mjs';
import { validateOutputs } from '../lib/report-validation.mjs';
import { reviewDate } from '../engine/scripts/lib/review-issue-metadata.mjs';
import { DIMENSIONS } from '../engine/scripts/validate-report.mjs';
import {renderReport} from '../engine/scripts/render-report.mjs';
const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../engine');

test('真实审查脚本预检、九维草稿、报告校验和交付完整通过', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'workflow-review-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'run'),
    delivery = path.join(root, 'outputs');
  await mkdir(path.join(workspace, 'work'), { recursive: true });
  await mkdir(delivery);
  const sourcePath = path.join(workspace, 'input.md');
  await writeFile(sourcePath, '# 示例资料\n\n说明：该示例不声明任何已验证的技术事实。\n');
  const task = { mode: 'review', feature: 'easygo-parallel', scenarios: [] },
    previous = {};
  const base = {
    task,
    engineRoot,
    workspace,
    delivery,
    sourcePath,
    previous,
    validateReports: validateOutputs,
    runScript: async (name, args) =>
      promisify(execFile)(process.execPath, [path.join(engineRoot, 'scripts', name), ...args], { cwd: workspace }),
  };
  const prepared = await validateStage({
    ...base,
    stage: { id: 'prepare' },
    data: { featureId: task.feature, inputPath: sourcePath },
  });
  previous.prepare = prepared.data;
  assert.ok(prepared.outputs.length);
  const preflight = JSON.parse(await readFile(prepared.data.preflightPath, 'utf8'));
  const report = {
    reviewVersion: '1.1',
    mode: 'document-review',
    input: { kind: 'file', value: sourcePath, reviewedSources: 1 },
    sourceIntegrity: preflight.sourceIntegrity,
    structureReview: { version: '1.1', scope: '测试输入，不声明真实模型审查结果', checks: STRUCTURE_CHECKS.map(([id]) => ({ id, status: 'limited', note: '流程测试未运行模型语义审查' })) },

    verdict: { label: '证据不足', score: null, summary: '技术事实未提供同版本证据，本测试不声明验证通过。' },
    integrationGate: 'insufficient_evidence',
    dimensions: DIMENSIONS.map(([id, name, weight]) => ({ id, name, weight, score: null, notes: '待技术取证' })),
    findings: [],
    pendingVerifications: [],
    evidence: [],
  };
  const draftPath = path.join(workspace, 'draft.json');
  await writeFile(draftPath, JSON.stringify(report));
  previous.quality = (await validateStage({ ...base, stage: { id: 'quality' }, data: { draftPath } })).data;
  const metadataPath = path.join(workspace, 'metadata.json');
  const manifestPath = path.join(workspace, 'parts.json');
  await writeFile(metadataPath, JSON.stringify({ verdict: { ...report.verdict, label: '基本合格但需修改' }, integrationGate: 'pass_with_warnings', sourceIntegrity: { status: 'verified', manifestUsed: true, items: [{ path: sourcePath }], warnings: [] } }));
  await writeFile(manifestPath, JSON.stringify({ parts: [{ kind: 'metadata', path: metadataPath }] }));
  previous.evidence = (
    await validateStage({ ...base, stage: { id: 'evidence' }, data: { partsPath: manifestPath } })
  ).data;
  const {reviewCompletion, ...savedReport} = JSON.parse(await readFile(previous.evidence.reportPath, 'utf8'));
  assert.deepEqual(savedReport, { ...report, input: preflight.input, reviewDate: reviewDate(), issueTrackingPolicy: 'initial-unfixed-v1' });
  assert.equal(reviewCompletion.status, 'partial');
  assert.equal(reviewCompletion.documents[0].status, 'unreviewed');
  assert.deepEqual(previous.evidence.reviewCompletion, reviewCompletion);
  const delivered = await validateStage({ ...base, stage: { id: 'deliver' }, data: {} });
  assert.equal(delivered.data.artifacts.length, 2);
  assert.ok(
    (await readFile(delivered.data.artifacts.find((a) => a.format === 'md').path, 'utf8')).includes('证据不足'),
  );
  await assert.rejects(renderReport({...report,reviewVersion:'invalid'},delivery,task.feature), /报告校验失败/);
  const result=delivered.data.result;
  await rm(delivered.data.artifacts.find(item=>item.format==='md').path);
  await assert.rejects(validateOutputs({result,task,engineRoot,delivery,render:false,validateContract:false}), /Markdown 渲染缺失/);
});

test('报告修复提示只带本次错误与契约位置，不追加无关官网复查任务', () => {
  const prompt=stagePrompt({task:{mode:'review'},stage:{id:'evidence',name:'证据核验',error:'findings[0].issue.dimension 无效；全部检查结果：/run/validation-feedback.json'},
    context:{},engineRoot,workspace:'/run',delivery:'/output',resultFile:'/run/result.json'});
  assert.match(prompt,/findings\[0\]\.issue\.dimension 无效/);
  assert.match(prompt,/validation-feedback\.json/);
  assert.match(prompt,/report-contract\.md/);
  assert.doesNotMatch(prompt,/须有官网复查链接|scope 显式含 version|location.quote 应逐字/);
});
test('交付阶段设备报告纯校验：render=false 不重复渲染 Markdown', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'workflow-render-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const shimEngine = path.join(root, 'engine'),
    delivery = path.join(root, 'outputs');
  await mkdir(path.join(shimEngine, 'scripts'), { recursive: true });
  await mkdir(path.join(shimEngine, 'capabilities'));
  await mkdir(delivery);
  // shim 引擎：记录 renderFeatureDeviceReport 调用次数，契约校验恒通过。
  const calls = path.join(root, 'render-calls.log');
  await writeFile(
    path.join(shimEngine, 'scripts', 'render-device-report.mjs'),
    `import {appendFile} from 'node:fs/promises';\nexport async function renderFeatureDeviceReport(){await appendFile(${JSON.stringify(calls)},'render\\n');return {demos:1};}\n`,
  );
  await writeFile(
    path.join(shimEngine, 'scripts', 'validate-development-report.mjs'),
    `export const validateDevelopmentReport=data=>({valid:!data.invalid,errors:['fixture invalid contract']});\n`,
  );
  await writeFile(
    path.join(shimEngine, 'capabilities', 'registry.json'),
    JSON.stringify({ features: [{ id: 'immersive-light', displayName: '沉浸光感', scenarios: 'capabilities/il.json' }] }),
  );
  await writeFile(
    path.join(shimEngine, 'capabilities', 'il.json'),
    JSON.stringify({ featureId: 'immersive-light', scenarios: [] }),
  );
  const reportDir = path.join(delivery, 'immersive-light');
  await mkdir(reportDir);
  const deviceJson = path.join(reportDir, 'device-report.json');
  await writeFile(
    deviceJson,
    JSON.stringify({ schemaVersion: '1.0', featureId: 'immersive-light', demos: [{ plan: { featureId: 'immersive-light' } }] }),
  );
  await writeFile(deviceJson.replace(/\.json$/, '.md'), '# 设备报告\n');
  const devJson = path.join(reportDir, 'development-verification-report.json');
  await writeFile(
    devJson,
    JSON.stringify({
      reports: [{ capabilityPackage: { featureId: 'immersive-light', scenarioId: 'IL-S001' }, input: { project: root } }],
    }),
  );
  await writeFile(devJson.replace(/\.json$/, '.md'), '# 开发报告\n');
  const base = {
    result: {
      status: 'completed',
      summary: '完成',
      featureId: 'immersive-light',
      project: '',
      reports: [
        { path: devJson, type: 'development' },
        { path: deviceJson, type: 'device' },
      ],
    },
    task: { mode: 'development', feature: 'immersive-light', scenarios: ['IL-S001'], target: 'existing', project: root },
    engineRoot: shimEngine,
    delivery,
  };
  const renderCalls = async () => ((await readFile(calls, 'utf8').catch(() => '')).match(/render/g) || []).length;
  // 交付语义（render=false）：纯契约与文件校验，不触发渲染。
  await validateOutputs({ ...base, render: false });
  assert.equal(await renderCalls(), 0, '交付阶段不得重复渲染设备报告');
  // 产出语义（verify 阶段，render 默认 true）：渲染一次即深度校验。
  await validateOutputs({ ...base });
  assert.equal(await renderCalls(), 1, '产出阶段渲染一次');
  // 再次交付语义仍不渲染：报告只渲染一次。
  await validateOutputs({ ...base, render: false });
  assert.equal(await renderCalls(), 1);
  const before=await readFile(devJson,'utf8');
  await writeFile(devJson,JSON.stringify({...JSON.parse(before),invalid:true}));
  await assert.rejects(validateStage({...base,workspace:root,stage:{id:'verify'},
    previous:{implement:{project:root}},data:{reports:base.result.reports},validateReports:validateOutputs}),/fixture invalid contract/);
  await writeFile(devJson,before);
  const delivered=await validateStage({...base,workspace:root,stage:{id:'deliver'},data:{},
    previous:{implement:{project:root},verify:{reports:base.result.reports}},validateReports:validateOutputs});
  assert.equal(delivered.data.artifacts.length,4);
  await rm(devJson.replace(/\.json$/,'.md'));
  await assert.rejects(validateStage({...base,workspace:root,stage:{id:'deliver'},data:{},
    previous:{implement:{project:root},verify:{reports:base.result.reports}},validateReports:validateOutputs}),/Markdown 渲染缺失/);
});
test('检查点变动、错误阶段协议及外部报告被拒绝', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'workflow-gate-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'evidence.json');
  await writeFile(file, '{}');
  const outputs = await checkpointOutputs([file], [root]);
  await writeFile(file, '{"changed":true}');
  await assert.rejects(checkCheckpoint({ name: '质量审查', outputs }), /已变化/);
  assert.throws(
    () => assertStageResult({ stageId: 'wrong', status: 'completed', summary: 'done', data: {} }, 'quality'),
    /无效/,
  );
  const workspace = path.join(root, 'run');
  await mkdir(workspace);
  await assert.rejects(
    validateStage({
      task: { mode: 'review' },
      stage: { id: 'quality' },
      data: { draftPath: file },
      workspace,
      delivery: workspace,
      engineRoot,
    }),
    /不在本轮/,
  );
});
