import test from 'node:test';
import assert from 'node:assert/strict';
import { validateExplorationPlan } from '../lib/capability-onboarding-exploration.mjs';
import { documentLinkDetails } from '../lib/capability-onboarding-docs.mjs';

test('探索计划只允许已发现候选、不重复、不超预算且停止语义一致', () => {
  const candidates = [{ id: 'a' }, { id: 'b' }];
  const valid = { stop: false, reason: '缺少API', gaps: ['事件接口'], selected: [{ id: 'a', reason: '必要依赖' }], excluded: [{ id: 'b', category: 'navigation', reason: '通用总览' }] };
  assert.equal(validateExplorationPlan(valid, candidates, 1), valid);
  for (const invalid of [
    { ...valid, selected: [{ id: 'external', reason: '未知' }] },
    { ...valid, excluded: [{ id: 'a', category: 'navigation', reason: '重复' }] },
    { ...valid, selected: [...valid.selected, { id: 'b', reason: '超限' }], excluded: [] },
    { ...valid, stop: true }, { ...valid, selected: [] }, { ...valid, gaps: '不合规' },
    { ...valid, excluded: [{ id: 'b', category: 'uncertain', reason: '不能自动排除' }] },
  ]) assert.throws(() => validateExplorationPlan(invalid, candidates, 1));
});

test('相对、引用及HTML链接保留标题与父页上下文供探索判断', () => {
  const base = 'https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/root';
  const details = documentLinkDetails('事件依赖：[**事件API**](../harmonyos-references/events)\n\n[指南][g]\n\n[g]: other\n\n<a href="html">导航总览</a>\n\n[外部](https://example.com)', base);
  assert.equal(details.length, 3);
  assert.equal(details[0].title, '事件API'); assert.match(details[0].context, /事件依赖/);
  assert.equal(details[1].title, '指南'); assert.equal(details[2].title, '导航总览');
});
