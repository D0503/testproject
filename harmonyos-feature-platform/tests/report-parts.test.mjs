import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assembleReport, alignInternalConflictQuotes, readDirectReport } from '../lib/report-parts.mjs';

test('小报告直接提交为独立快照，大报告需分片且大小按 UTF-8 计算',()=>{
  const report={findings:[],evidence:[],pendingVerifications:[]};
  const checked=readDirectReport(report);
  checked.findings.push({id:'new'});
  assert.deepEqual(report.findings,[]);
  assert.throws(()=>readDirectReport({text:'中'.repeat(22000)}),/超过 64KB/);
  assert.throws(()=>readDirectReport([]),/JSON 对象/);
  assert.throws(()=>readDirectReport(JSON.parse('{"__proto__":{}}')),/JSON 对象/);
});

test('报告增量合并保留草稿、替换同 id 项并清除已解决待核项', async () => {
  const base = { findings: [{ id: 'F1', status: 'pending' }], evidence: [], pendingVerifications: ['old'], input: { reviewedSources: 1 } };
  const files = { a: [{ id: 'F1', status: 'confirmed' }], b: [{ id: 'E1' }], c: { verdict: { label: '不合格' } } };
  const report = await assembleReport({ replace: ['pendingVerifications'], parts: [{ kind: 'findings', path: 'a' }, { kind: 'evidence', path: 'b' }, { kind: 'metadata', path: 'c' }] }, async file => files[file], base);
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].status, 'confirmed');
  assert.deepEqual(report.pendingVerifications, []);
  assert.equal(report.input.reviewedSources, 1);
  assert.equal(base.findings[0].status, 'pending');
});
test('报告拒绝未知类型、重复路径、超大分片和 metadata 覆盖集合', async () => {
  for (const parts of [[{kind:'oops',path:'a'}], [{kind:'evidence',path:'a'},{kind:'evidence',path:'a'}]])
    await assert.rejects(assembleReport({parts}, async()=>[]));
  await assert.rejects(assembleReport({parts:[{kind:'evidence',path:'a'}]}, async()=>Array(21).fill({})));
  await assert.rejects(assembleReport({parts:[{kind:'metadata',path:'a'}]}, async()=>({findings:[]})));
});


function conflictReport() {
  const claim = '绑定需要权限A和权限B，且使用前应申请权限A和权限B。';
  return {
    findings: [{ id: 'DOC-001', status: 'confirmed', claimScope: 'internal_consistency',
      location: { source: '/source.md', quote: '绑定需要权限A和权限B。' },
      evidenceRefs: ['EVID-001', 'EVID-002'],
      internalConflict: { left: { evidenceRef: 'EVID-001', statement: claim },
        right: { evidenceRef: 'EVID-002', statement: '示例只申请权限A。' } },
    }],
    evidence: [{ id: 'EVID-001', type: 'target', source: '/source.md', claim },
      { id: 'EVID-002', type: 'internal', source: '/source.md', claim: '示例只申请权限A。' }],
  };
}

test('句末句号差异只缩短引文，保留主张、证据和审查结论，并记录修改', () => {
  const report = conflictReport();
  const before = structuredClone(report);
  const changes = alignInternalConflictQuotes(report);
  assert.equal(report.findings[0].location.quote, '绑定需要权限A和权限B');
  assert.deepEqual(report.evidence, before.evidence);
  assert.deepEqual(report.findings[0].internalConflict, before.findings[0].internalConflict);
  assert.equal(report.findings[0].status, 'confirmed');
  assert.deepEqual(changes.map(c => [c.findingId, c.before, c.after]), [['DOC-001', '绑定需要权限A和权限B。', '绑定需要权限A和权限B']]);
  assert.deepEqual(alignInternalConflictQuotes(report), []);
});

test('内容、否定词、证据来源或原子主张不一致时不自动修正引文', () => {
  const mutations = [
    r => { r.findings[0].location.quote = '绑定不需要权限A和权限B。'; },
    r => { r.evidence[0].source = '/different.md'; },
    r => { r.evidence[0].claim = '不同的证据主张'; },
    r => { r.findings[0].evidenceRefs = ['EVID-002']; },
    r => { r.evidence[0].type = 'official_api'; },
    r => { r.findings[0].status = 'pending'; },
    r => { r.findings[0].location.quote = '。'; },
    r => { r.findings[0].location.quote = '绑定需要权限A和权限B;'; },
  ];
  for (const mutate of mutations) {
    const report = conflictReport();
    mutate(report);
    const before = structuredClone(report);
    assert.deepEqual(alignInternalConflictQuotes(report), []);
    assert.deepEqual(report, before);
  }
});
