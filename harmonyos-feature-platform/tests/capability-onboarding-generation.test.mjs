import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCapabilityPackage, validateGenerationResult } from '../lib/capability-onboarding-generation.mjs';
import { executionError } from '../lib/errors.mjs';
const source='https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/new-feature';
const context={documents:[{url:source,included:true,role:'guide',title:'Guide'}],analyses:[{notes:'summary'}],structureDraft:{},contract:'contract',expectedFeatureId:null};
const plan={feature:{id:'feature',displayName:'特性',aliases:[]},routePlans:[{id:'route',title:'路线'}],scenarioPlans:[{id:'first',title:'首个场景',route:'route'},{id:'second',title:'第二场景',route:'route'}]};
const common={schemaVersion:'1.0',featureId:'feature',displayName:'特性',defaultRoute:'route',routes:[{id:'route'}],projectSignals:[],safety:{},verification:{}};
const resultFor=c=>{
 const unit=c.generationUnit;
 if(unit.kind==='plan')return structuredClone(plan);
 if(unit.kind==='common')return {common:Object.fromEntries(unit.fields.map(k=>[k,common[k]]))};
 const scene=id=>({id,displayName:id,route:'route',sources:[c.sourceMap.entryPoints[0].snapshotId],intentPatterns:['feature'],intentGroups:[],targets:{},criteriaSpec:{required:[{topic:'theme'}],conflictProbes:[]},expectedOutcomeTemplates:{},implementation:{},staticRules:[],negativeCases:[],requiredChecks:['static','build']});
 if(unit.kind==='scenarios')return {scenarios:unit.scenarioIds.map(scene)};
 if(unit.kind==='scenario-fields')return {scenario:Object.fromEntries(unit.fields.filter(k=>k!=='demoValidation').map(k=>[k,scene(unit.scenarioId)[k]]))};
 if(unit.kind==='routing')return {routing:'# route',summary:'待运行验证'};
 throw new Error('unexpected unit');
};
async function run(runAI,{saved=null,ctx=context,forceSplit=false,signal=new AbortController().signal}={}){
 let state=saved;const progress=[];
 try {const value=await generateCapabilityPackage({context:ctx,forceSplit,runAI,readState:async()=>state,saveState:async s=>{state=structuredClone(s)},onProgress:async s=>progress.push(s),signal});return {value,state,progress};}
 catch(error){error.savedState=state;throw error;}
}
test('小能力包维持单次生成，不额外调用规划或正文分析',async()=>{
 const calls=[];const result=await run(async(phase,key,c)=>{calls.push(phase);assert.equal(c.recoveryStrategy,'split');return {feature:{id:'feature'}}});
 assert.deepEqual(calls,['merge']);assert.equal(result.state.mode,'single');
});
test('大范围分件共享计划和平台来源，完整组装且不读正文',async()=>{
 const ctx={...context,documents:Array.from({length:13},(_,i)=>({...context.documents[0],url:source+'-'+i}))};const calls=[];
 const result=await run(async(phase,key,c)=>{assert.equal(phase,'generate');calls.push(c.generationUnit.kind);return resultFor(c)},{ctx});
 assert.deepEqual(calls,['plan','common','scenarios','routing']);assert.equal(result.value.scenarios.scenarios.length,2);assert.equal(result.value.scenarios.entryPoints.length,13);assert.equal(result.state.mode,'parts');
 assert.ok(result.value.scenarios.scenarios.every(s=>s.route==='route'&&result.value.scenarios.entryPoints.some(e=>s.sources.includes(e.snapshotId))));
});
test('完整输出超限自动切换，场景组及单场景可继续按字段拆小',async()=>{
 let singles=0;const calls=[];
 const result=await run(async(phase,key,c)=>{
  if(phase==='merge'){singles++;throw executionError('length','output_limit')}
  const u=c.generationUnit;calls.push(u.kind);
  if(u.kind==='scenarios' || (u.kind==='scenario-fields'&&u.fields.length>5))throw executionError('length','output_limit');
  return resultFor(c);
 });
 assert.equal(singles,1);assert.equal(result.value.scenarios.scenarios.length,2);assert.ok(calls.includes('scenario-fields'));assert.ok(result.state.recoveries>1);
 assert.equal(new Set(result.value.scenarios.scenarios.map(s=>s.id)).size,2);
});
test('失败后恢复仅生成未完成单元，保留公共结构和来源映射',async()=>{
 let saved;try{await run(async(phase,key,c)=>{if(c.generationUnit.kind==='scenarios')throw new Error('network');return resultFor(c)},{forceSplit:true})}catch(e){saved=e.savedState}
 assert.ok(saved);const calls=[];
 const resumed=await run(async(phase,key,c)=>{calls.push(c.generationUnit.kind);return resultFor(c)},{saved,forceSplit:true});
 assert.deepEqual(calls,['scenarios','routing']);assert.equal(resumed.value.scenarios.scenarios.length,2);
});
test('权限失败不盲目重试；最小字段输出超限仅自动恢复两次',async()=>{
 let attempts=0;await assert.rejects(run(async()=>{attempts++;throw new Error('permission denied')}),/permission/);assert.equal(attempts,1);
 let leaf=0;await assert.rejects(run(async(phase,key,c)=>{if(c.generationUnit.kind==='common'){if(c.generationUnit.fields.length===1)leaf++;throw executionError('length','output_limit')}return resultFor(c)},{forceSplit:true}),/length/);
 assert.equal(leaf,3);
});
test('生成单元不允许漏场景、重复场景或额外字段',()=>{
 assert.throws(()=>validateGenerationResult({scenarios:[{id:'first'},{id:'first'}]},{kind:'scenarios',scenarioIds:['first','second']}),/不一致/);
 assert.throws(()=>validateGenerationResult({common:{routes:[],scenarios:[]}},{kind:'common',fields:['routes']}),/不一致/);
});
test('取消不触发自动拆分或重试',async()=>{
 const controller=new AbortController();let calls=0;
 await assert.rejects(run(async()=>{calls++;controller.abort();throw executionError('length','output_limit')},{signal:controller.signal}),/length/);assert.equal(calls,1);
});

test('工具调用自动续跑耗尽后可改用更小的生成单元',async()=>{
 const result=await run(async(phase,key,c)=>{if(phase==='merge')throw executionError('invalid tool','tool_protocol');return resultFor(c)});
 assert.equal(result.state.mode,'parts');assert.equal(result.value.scenarios.scenarios.length,2);
});
test('已拆分的成功单元恢复时不再次尝试失败父单元',async()=>{
 let saved;
 try{await run(async(phase,key,c)=>{
  if(c.generationUnit.kind==='scenarios'&&c.generationUnit.scenarioIds.length>1)throw executionError('length','output_limit');
  if(c.generationUnit.kind==='routing')throw new Error('interrupted');return resultFor(c);
 },{forceSplit:true})}catch(e){saved=e.savedState}
 const calls=[];await run(async(phase,key,c)=>{calls.push(c.generationUnit.kind);return resultFor(c)},{forceSplit:true,saved});
 assert.deepEqual(calls,['routing']);
});

test('单元格式错误只修复当前单元并保留提纲',async()=>{
 let commonCalls=0;const calls=[];
 const result=await run(async(phase,key,c)=>{
  calls.push(c.generationUnit.kind);
  if(c.generationUnit.kind==='common'&&commonCalls++===0)return {common:{}};
  if(c.generationUnit.kind==='common')assert.equal(c.generationErrors.length,1);
  return resultFor(c);
 },{forceSplit:true});
 assert.equal(calls.filter(x=>x==='plan').length,1);assert.equal(commonCalls,2);assert.equal(result.value.scenarios.featureId,'feature');
});

test('扩充已有包沿用原来源ID与路线，不改动输入中的人工结构',async()=>{
 const existing={feature:{id:'feature'},scenarios:{routes:[{id:'route'}],scenarios:[{id:'first'}],entryPoints:[{snapshotId:'manual-source',officialUrl:source,title:'旧来源'}],reviewDocuments:[{snapshotId:'manual-source',role:'guide'}]}};
 const ctx={...context,expectedFeatureId:'feature',existing};const before=structuredClone(ctx);
 const result=await run(async(phase,key,c)=>{
  const unit=c.generationUnit;
  if(unit.kind==='plan')return {...structuredClone(plan),routePlans:[],scenarioPlans:[plan.scenarioPlans[1]]};
  if(unit.kind==='common'){const result=resultFor(c);if(Object.hasOwn(result.common,'routes'))result.common.routes=[];return result}
  return resultFor(c);
 },{ctx,forceSplit:true});
 assert.equal(result.value.scenarios.scenarios[0].id,'second');assert.deepEqual(result.value.scenarios.scenarios[0].sources,['manual-source']);
 assert.deepEqual(ctx,before);assert.deepEqual(result.value.scenarios.routes,[]);
});
