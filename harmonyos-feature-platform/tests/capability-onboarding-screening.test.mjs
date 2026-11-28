import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeScreeningResult } from '../lib/capability-onboarding-screening.mjs';

test('摘要轻微超长只截短展示，不丢弃分类与完整覆盖结论', () => {
  const source = { decisions:[{id:'a',category:'generic',reason:'通用资料',summary:'摘'.repeat(1002)}] };
  const normalized = normalizeScreeningResult(source,[{id:'a'}]);
  assert.equal(normalized.decisions[0].summary.length,1000);
  assert.equal(normalized.decisions[0].category,'generic');
  assert.equal(source.decisions[0].summary.length,1002);
  assert.equal(normalized.screeningWarnings.length,1);
});

test('覆盖与分类错误仍拒绝，不把缺项、未知或重复ID当作筛选成功', () => {
  const item={id:'a',category:'core',reason:'强相关'};
  for(const decisions of [[],[item,item],[{...item,id:'invented'}],[{...item,category:'anything'}],[{...item,summary:[]}],[{...item,reason:''}]])
    assert.throws(()=>normalizeScreeningResult({decisions},[{id:'a'}]));
});
