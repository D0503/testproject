import test from 'node:test';
import assert from 'node:assert/strict';
import { documentChunks, documentBatches, updateGlobalConstraints } from '../lib/capability-onboarding-chunks.mjs';
const url='https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/example';
const split=(content,target=700,budget=5000)=>documentChunks({url,title:'示例文档',content},target,budget);

test('章节优先且逐字符覆盖原文，后续分片带大纲、章节路径与可定位前言约束候选',()=>{
  const source='# 功能指南\n\n仅允许已激活的应用调用。\n\n## 前置条件\n\n需要特有权限。\n\n## 功能一\n\n'+ '功能一说明。'.repeat(90)+'\n\n### 示例\n\n'+ '示例说明。'.repeat(90)+'\n\n## 功能二\n\n'+ '功能二说明。'.repeat(90);
  const parts=split(source);
  assert.ok(parts.length>1);assert.equal(parts.map(p=>p.content).join(''),source);
  let offset=0;
  for(const [i,p] of parts.entries()){
    assert.equal(p.offset,offset);assert.equal(p.partIndex,i);assert.equal(p.partCount,parts.length);
    assert.equal(source.slice(p.offset,p.offset+p.length),p.content);offset+=p.length;
    assert.ok(p.documentContext.outline.some(h=>h.title==='功能二'));
    for(const candidate of p.documentContext.globalConstraintCandidates)assert.equal(source.slice(candidate.offset,candidate.offset+candidate.quote.length),candidate.quote);
  }
  assert.ok(parts.some(p=>p.sectionPath.includes('功能二')));
  assert.match(parts.at(-1).documentContext.preamble.text,/仅允许已激活/);
});

test('围栏代码、嵌套列表代码及表格完整保留，代码中的伪标题不进入大纲',()=>{
  const code='````ts\n# 不是真标题\n'+ 'const x = 1;\n'.repeat(90)+'```\n````\n';
  const nested='- 示例\n\n    ```ts\n'+ '    const y = 2;\n'.repeat(60)+'    ```\n';
  const table='| 名称 | 约束 |\n| --- | --- |\n'+ '| API | 专属权限 |\n'.repeat(90);
  const source='# 文档\n\n'+code+'\n## 表格\n\n'+table+'\n## 列表示例\n\n'+nested;
  const parts=split(source);
  assert.equal(parts.map(p=>p.content).join(''),source);
  for(const atomic of [code,table])assert.ok(parts.some(p=>p.content.includes(atomic)));
  assert.ok(parts.some(p=>p.content.includes('    ```ts\n')&&p.content.includes('    ```\n')));
  assert.ok(parts.every(p=>!p.documentContext.outline.some(h=>h.title==='不是真标题')));
});

test('Setext标题和CRLF定位正确，超长无结构段落显式标识续片且不切坏emoji',()=>{
  const source='文档标题\r\n========\r\n\r\n章节\r\n----\r\n\r\n'+'😀'.repeat(1000);
  const parts=split(source,701);
  assert.equal(parts.map(p=>p.content).join(''),source);
  assert.ok(parts[0].documentContext.outline.some(h=>h.title==='章节'));
  assert.ok(parts.some(p=>p.splitReason==='oversized-paragraph'));
  for(const p of parts){assert.ok(!/[\uD800-\uDBFF]$/.test(p.content));assert.ok(!/^[\uDC00-\uDFFF]/.test(p.content));}
});

test('单个结构超过可安全输入的正文预算时明确停止，不硬切代码或表格',()=>{
  assert.throws(()=>split('```ts\n'+'code\n'.repeat(1500)+'```\n',700,5000),/代码块.*不能安全切分/);
  assert.throws(()=>split('| a | b |\n|---|---|\n'+'| x | y |\n'.repeat(1000),700,5000),/表格.*不能安全切分/);
});

test('全篇约束合并去重并定位真实来源，缺失或歧义引文不可提升为全篇事实',()=>{
  const source='前言：仅管理应用可用。\n重复说明\n重复说明';
  const c=updateGlobalConstraints([],[{text:'仅管理应用',quote:'仅管理应用可用。'}],source);
  assert.equal(c[0].offset,3);assert.equal(updateGlobalConstraints(c,c,source).length,1);
  assert.throws(()=>updateGlobalConstraints(c,[{text:'臆测',quote:'任何应用可用'}],source),/引文缺失/);
  assert.throws(()=>updateGlobalConstraints(c,[{text:'未知范围',quote:'重复说明'}],source),/位置不唯一/);
});

test('分批预算包含衔接与章节上下文，不丢正文、不合并超预算普通批次',()=>{
  const source='# 指南\n\n'+ '段落说明。\n\n'.repeat(9000);
  const batches=documentBatches([{url,content:source}]);
  assert.equal(batches.flat().map(p=>p.content).join(''),source);
  for(const b of batches)assert.ok(b.length===1||b.reduce((n,p)=>n+JSON.stringify(p).length,0)<=48000);
});
