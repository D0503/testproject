import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareCapabilityModeling, validateModelingReview } from '../lib/capability-onboarding-modeling.mjs';
import { documentChunks, documentChunkVersion } from '../lib/capability-onboarding-chunks.mjs';
import { sha256 } from '../lib/capability-onboarding-docs.mjs';
const content = '# 功能\n\n特性的场景、接口和约束。';
const doc = { id:'source', included:true, url:'https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/example', title:'特性', sha256:sha256(content) };
const parts = documentChunks({...doc,content});
const ready = documents => ({ready:true,documentIds:documents.map(d=>d.id),notes:'结构信息充足，规范事实待执行验证',gaps:[],draft:{scenarios:['scene']}});
async function run(runAI, saved, jobExtra={}, overrides={}) {
 let state=saved, progress=[];
 const value=await prepareCapabilityModeling({job:{documents:[doc],...jobExtra},fingerprint:'scope',contract:'existing schema',existing:null,
 loadPage:async()=>({content}),loadSummary:async()=>({sha256:doc.sha256,chunkVersion:documentChunkVersion,parts:parts.map(p=>({...p,content:undefined,summary:'功能和约束主题',category:'core'}))}),
 readState:async()=>state,saveState:async s=>{state=structuredClone(s)},onProgress:async p=>progress.push(p),runAI,signal:new AbortController().signal,...overrides});
 return {value,state,progress};
}
test('复用筛选摘要直接建模，不强制调用正文分析；就绪状态可恢复',async()=>{
 let calls=[];const first=await run(async(phase,key,c)=>{calls.push(phase);return ready(c.documents)});
 assert.deepEqual(calls,['model']);assert.equal(first.state.reusedDocuments,1);assert.equal(first.state.readCharacters,0);assert.ok(first.value.draft);
 await run(async()=>assert.fail('就绪结构应复用'),first.state);
});
test('具体缺口只补读指定已确认分片，保留章节上下文',async()=>{
 let calls=[];const result=await run(async(phase,key,c)=>{calls.push(phase);
 if(phase==='model')return c.completedPartIds.length ? ready(c.documents) : {ready:false,documentIds:['source'],notes:'缺少一个结构主题',gaps:[{id:'gap',field:'criteriaSpec',missing:'接口适用条件',documentId:'source',partId:parts[0].id}]};
 assert.equal(c.analysisPurpose,'gap-fill');assert.equal(c.documents.length,1);assert.ok(c.documents[0].documentContext);assert.equal(c.requestedGaps[0].field,'criteriaSpec');
 return {coveredParts:[parts[0].id],notes:'适用条件主题',globalConstraints:[]};});
 assert.deepEqual(calls,['model','analyze','model']);assert.equal(result.state.supplements.length,1);assert.equal(result.state.readCharacters,content.length);
});
test('禁止从缺口扩大已确认来源范围',()=>{
 assert.throws(()=>validateModelingReview({ready:false,documentIds:['source'],notes:'缺口',gaps:[{id:'g',field:'x',missing:'y',documentId:'outside',partId:'invented'}]},[{...doc,parts}]),/已确认/);
});
test('额度耗尽暂停且不生成包，明确追加额度后复用检查点',async()=>{
 const first=await run(async(phase,key,c)=>ready(c.documents));
 const state=first.state;state.ready=false;state.rounds=3;state.review={gaps:[{missing:'接口主题'}]};state.pending={started:false,requests:[{documentId:'source',url:doc.url,partId:parts[0].id,gaps:[]}]};
 const blocked=await run(async()=>assert.fail('额度耗尽不能继续读取'),state);
 assert.equal(blocked.value,null);assert.equal(blocked.state.budgetBlocked,true);assert.equal(blocked.progress.at(-1).status,'waiting');
 const resumed=await run(async(phase,key,c)=>phase==='analyze'?{coveredParts:[parts[0].id],notes:'主题',globalConstraints:[]}:ready(c.documents),blocked.state,{modelingAllowance:{fingerprint:'scope',limits:{maxRounds:6,maxCharacters:288000}}});
 assert.equal(resumed.state.rounds,4);assert.ok(resumed.value);
});

test('历史摘要保留覆盖限制，缺失摘要不冒充已读全文',async()=>{
 const legacy={...doc,filter:{sha256:doc.sha256,summary:'历史结构摘要'}};
 const result=await run(async(phase,key,c)=>{assert.equal(c.documents[0].summaryCoverage,'legacy-limited');assert.match(JSON.stringify(c.analyses),/legacy-summary-coverage-unknown/);return ready(c.documents)},null,{documents:[legacy]},{loadSummary:async()=>null});
 assert.equal(result.state.reusedDocuments,1);assert.equal(result.state.limitedSummaries,1);assert.equal(result.state.readCharacters,0);
});
test('范围指纹变化使旧结构检查点失效，重新检查摘要而非使用旧就绪状态',async()=>{
 const initial=await run(async(phase,key,c)=>ready(c.documents));initial.state.fingerprint='old-scope';let checked=false;
 await run(async(phase,key,c)=>{checked=true;return ready(c.documents)},initial.state);assert.ok(checked);
});
