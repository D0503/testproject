import test from 'node:test';
import assert from 'node:assert/strict';
import {validateFindingAdmission} from '../engine/scripts/lib/review-finding-admission.mjs';
import {checkReviewReport} from '../engine/scripts/lib/review-report-check.mjs';
import {reviewSystemInstructions} from '../lib/review-agent.mjs';

const finding = overrides => ({id: 'DOC-001', status: 'confirmed', evidenceRefs: ['EVID-001'], ...overrides});
const report = item => ({findingAdmissionVersion: '1.0', evidence: [{id: 'EVID-001'}], findings: [item]});
const admission = overrides => ({kind: 'other', basis: '原文参数与同版本声明不同', evidenceAssessment: '同版本声明约束该参数，示例违反此约束', evidenceRefs: ['EVID-001'], ...overrides});

test('API片段缺少导入：无覆盖责任不能准入，所有严重度均适用', () => {
  for (const severity of ['High', 'Medium', 'Low', 'Suggestion']) {
    const item = finding({severity, admission: admission({kind: 'omission'})});
    assert.match(validateFindingAdmission(report(item)).join('\n'), /coverageObligation/);
    item.admission.coverageObligation = '本节明确承诺完整可运行工程，回查前文和工程入口均无该导入';
    assert.deepEqual(validateFindingAdmission(report(item)), []);
  }
});

test('路径与URI差异：标为ambiguous也必须排除兼容输入解释', () => {
  const item = finding({status: 'ambiguous', admission: admission({kind: 'difference'})});
  assert.match(validateFindingAdmission(report(item)).join('\n'), /alternativesExcluded/);
  item.admission.alternativesExcluded = '同版本接口约定只支持URI，路径输入的失败已复现，场景与重载一致';
  assert.deepEqual(validateFindingAdmission(report(item)), []);
});

test('未决技术问题和无依据的比例改写不能提交为正式问题', () => {
  assert.match(validateFindingAdmission(report(finding({status: 'pending', admission: admission()}))).join('\n'), /pendingVerifications/);
  const item = finding({suggestedRewrite: '范围改为3:4至16:9', admission: admission()});
  assert.match(validateFindingAdmission(report(item)).join('\n'), /rewriteBasis/);
  item.admission.rewriteBasis = 'EVID-001 的同版本设计规范明确给出此范围';
  assert.deepEqual(validateFindingAdmission(report(item)), []);
});

test('准入证据必须存在且属于本问题；旧报告兼容', () => {
  assert.deepEqual(validateFindingAdmission({findings: [finding()]}), []);
  assert.match(validateFindingAdmission(report(finding())).join('\n'), /问题准入依据/);
  const item = finding({admission: admission({evidenceRefs: ['EVID-404']})});
  assert.match(validateFindingAdmission(report(item)).join('\n'), /不存在.*EVID-404/);
  assert.match(validateFindingAdmission(report(item)).join('\n'), /必须属于/);
});

test('新预检强制准入标记，模型无法通过省略报告字段绕过', async () => {
  const checked = await checkReviewReport({report: {findings: [finding()], evidence: [{id: 'EVID-001'}]}, preflight: {findingAdmissionVersion: '1.0'}});
  assert.equal(checked.report.findingAdmissionVersion, '1.0');
  assert.ok(checked.errors.some(error => error.includes('问题准入依据')));
});

test('持续审查注入覆盖责任、合理解释、待核不扣分和改写证据要求', () => {
  const text = reviewSystemInstructions(new URL('../engine', import.meta.url).pathname);
  for (const rule of ['缺失项的覆盖责任', '两种写法均合法', '不据此扣分', 'rewriteBasis', '未命中排除规则不代表满足问题准入标准']) assert.ok(text.includes(rule), rule);
});
