import test from 'node:test';
import assert from 'node:assert/strict';
import { developmentReportCollectionMarkdown } from '../engine/scripts/render-development-report.mjs';

function fixture() {
  return {
    input: { project: '/demo', goal: '卡片动效', deviceType: 'real-device', device: 'device-1', buildEnvironment: { sdk: '/sdk' }, navigation: null },
    capabilityPackage: { scenarioId: 'LF-S001', route: 'live-form', frozenAt: '2026-10-31', conflictingCriteriaRefs: [] },
    verdict: { status: 'passed', summary: '检查通过', matchedCriteriaRefs: [] },
    compatibility: { status: 'supported', reasons: [] },
    normativeBasis: [{ id: 'C01', statement: '动效结束后回落', sources: [{ title: '官网', officialUrl: 'https://developer.huawei.com/example' }] }],
    checks: {
      build: { required: true, status: 'passed', summary: '构建成功' },
      runtime: { required: true, status: 'passed', summary: '用户观察动效播放' },
      visual: { required: true, status: 'passed', summary: '截图未捕获激活态，用户观察补充' },
    },
    implementation: { recordStatus: 'recorded', baselineAvailable: true, steps: [{ id: 'S01', status: 'applied', description: '实现卡片', locations: [{ path: 'Widget.ets' }], issues: [], basis: [] }], requirements: [], uncoveredChanges: [] },
    changes: [{ path: 'Widget.ets', diff: 'secret-diff-marker' }], pendingVerifications: [],
    evidence: [
      { id: 'E1', type: 'screenshot', summary: '初始状态', path: '/report/evidence/image.png', sha256: 'same' },
      { id: 'E2', type: 'screenshot', summary: '基线', path: '/report/evidence/image.png', sha256: 'same' },
      { id: 'E3', type: 'device_log', summary: '设备信息解析失败，重新安装' },
      { id: 'E5', type: 'device_log', summary: '导航编排：passed', details: { targetDescription: '桌面卡片', executedSteps: [{ stepId: 'N01', action: 'tap', status: 'passed' }] } },
    ],
  };
}

test('开发报告突出观察与证据限制，合并重复截图并保留证据编号', () => {
  const report = fixture(), before = structuredClone(report);
  const md = developmentReportCollectionMarkdown({ project: '/demo', reports: [report] }, '/report');
  assert.match(md, /\| 卡片动效 \| 通过 \| 通过/);
  assert.match(md, /用户观察动效播放/);
  assert.match(md, /截图未捕获激活态，用户观察补充/);
  assert.match(md, /系统版本：未记录/);
  assert.match(md, /E1：初始状态；E2：基线/);
  assert.equal((md.match(/!\[/g) || []).length, 1);
  assert.match(md, /设备信息解析失败，重新安装/);
  assert.match(md, /N01：tap，通过/);
  assert.doesNotMatch(md, /secret-diff-marker/);
  assert.deepEqual(report, before);
});

test('未执行、失败与规范冲突均保留原因，缺失截图不生成失效链接', () => {
  const report = fixture();
  report.checks.build = { required: true, status: 'failed', summary: '编译错误' };
  report.checks.runtime = { required: true, status: 'not_run', summary: '等待构建' };
  report.pendingVerifications = [{ id: 'P01', level: 'runtime', reason: '需要设备' }];
  report.capabilityPackage.conflictingCriteriaRefs = ['C01'];
  report.evidence = [{ id: 'E4', type: 'screenshot', summary: '缺失截图', path: null, previewMissing: true }];
  const md = developmentReportCollectionMarkdown({ project: '/demo', reports: [report] }, '/report');
  assert.match(md, /构建 失败：编译错误/);
  assert.match(md, /运行 未执行：等待构建/);
  assert.match(md, /需要设备/);
  assert.match(md, /规范冲突：C01/);
  assert.match(md, /截图文件缺失，无法预览/);
  assert.doesNotMatch(md, /!\[/);
});
