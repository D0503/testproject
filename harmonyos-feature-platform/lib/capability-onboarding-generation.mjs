import { sha256 } from './capability-onboarding-docs.mjs';
import { registerConfirmedDocuments } from './capability-onboarding-plan.mjs';

export const generationVersion = 'adaptive-generation-v1';
const object = x => x && typeof x === 'object' && !Array.isArray(x);
const idPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const scenarioFields = ['id','displayName','route','intentPatterns','intentGroups','targets','sources','criteriaSpec','expectedOutcomeTemplates','demoValidation','implementation','staticRules','negativeCases','requiredChecks'];
const commonFields = ['schemaVersion','featureId','displayName','defaultRoute','routes','projectSignals','safety','verification'];
export const isOutputLimit = error => error?.codeCategory === 'output_limit' || error?.code === 'output_limit';
const canSplit = error => isOutputLimit(error) || error?.codeCategory === 'tool_protocol';

export function validateGenerationResult(result, unit) {
  if (!object(result)) throw Object.assign(new Error('生成单元必须返回 JSON 对象'),{codeCategory:'generation_contract'});
  if (typeof result.question === 'string' && result.question.trim()) return result;
  const fail = () => { throw Object.assign(new Error('生成单元输出与计划不一致：' + unit.kind),{codeCategory:'generation_contract'}); };
  if (unit.kind === 'plan') {
    if (!object(result.feature) || !idPattern.test(result.feature.id || '') || result.feature.id.length > 64 || !Array.isArray(result.scenarioPlans) || result.scenarioPlans.length > 100 || !Array.isArray(result.routePlans)) fail();
    for (const list of [result.scenarioPlans,result.routePlans]) {
      if (list.some(s=>!object(s)) || new Set(list.map(s=>s.id)).size !== list.length || list.some(s=>typeof s.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$/.test(s.id) || typeof s.title!=='string' || !s.title.trim())) fail();
    }
    const routes = new Set([...(unit.existingRouteIds || []), ...result.routePlans.map(r=>r.id)]);
    if (result.scenarioPlans.some(s=>typeof s.route!=='string' || !routes.has(s.route))) fail();
    if (JSON.stringify(result).length > 24000) throw Object.assign(new Error('统一提纲输出过大，应精简主题描述'), {codeCategory:'output_limit'});
    if(result.routePlans.some(r=>(unit.existingRouteIds||[]).includes(r.id)) || result.scenarioPlans.some(s=>(unit.existingScenarioIds||[]).includes(s.id))) fail();
  } else if (unit.kind === 'common') {
    if (!object(result.common) || Object.keys(result.common).some(k=>!unit.fields.includes(k))) fail();
    if (unit.fields.some(k=>!Object.hasOwn(result.common,k))) fail();
  } else if (unit.kind === 'scenarios') {
    if (!Array.isArray(result.scenarios) || JSON.stringify(result.scenarios.map(s=>s?.id).sort()) !== JSON.stringify([...unit.scenarioIds].sort())) fail();
  } else if (unit.kind === 'scenario-fields') {
    if (!object(result.scenario) || Object.keys(result.scenario).some(k=>!unit.fields.includes(k)) || unit.fields.filter(k=>!['intentGroups','demoValidation'].includes(k)).some(k=>!Object.hasOwn(result.scenario,k))) fail();
  } else if (unit.kind === 'routing') {
    if (typeof result.routing!=='string' || typeof result.summary!=='string' || result.summary.length>5000) fail();
  } else fail();
  return result;
}

export async function generateCapabilityPackage({context,runAI,readState,saveState,onProgress,signal:parentSignal,forceSplit=false}) {
  const controller = new AbortController();
  let timer;
  const signal=AbortSignal.any([parentSignal,controller.signal]);
  const fingerprint=sha256(JSON.stringify([generationVersion,context]));
  let state=await readState();
  if (state?.fingerprint!==fingerprint) state={version:generationVersion,fingerprint,mode:'single',completed:{},split:false,recoveries:0};
  timer=setTimeout(()=>controller.abort(),30*60*1000);
  const save=async(label='')=>{
    await saveState(state);
    await onProgress({generation:{mode:state.mode,completedUnits:Object.keys(state.completed).length,currentUnit:label,recoveries:state.recoveries,split:state.split}});
  };
  const call=async(phase,key,input)=>{
    if(signal.aborted)throw new Error(parentSignal.aborted?'任务已暂停':'能力包生成达到30分钟保护边界，已完成单元已保存，可继续当前阶段');
    return runAI(phase,key,input,signal);
  };
  const unit=async(kind,options={})=>{
    const generationUnit={kind,...options};const key=sha256(JSON.stringify(generationUnit));
    if(state.completed[key])return validateGenerationResult(state.completed[key],generationUnit);
    await save(kind==='scenarios'?`场景组 · ${options.scenarioIds.join('、')}`:kind==='scenario-fields'?`场景字段 · ${options.scenarioId}`:kind==='common'?'公共结构':kind==='plan'?'统一生成提纲':'路由说明');
    const input={...context,generationUnit,generationPlan:state.plan || null,sharedCommon:state.common || null,sourceMap:state.sourceMap || null,recoveryStrategy:'split'};
    const generationErrors=[];
    for(let repair=0;repair<=2;repair++){
      try {
        const result=await call('generate',`${generationVersion}-${fingerprint}-${key}-repair-${repair}`,{...input,generationErrors});
        if(!result)return null;
        validateGenerationResult(result,generationUnit);
        state.completed[key]=result;await save();return result;
      }catch(error){
        if(signal.aborted||error.codeCategory!=='generation_contract'||repair===2)throw error;
        generationErrors.push(error.message);await save(`修复当前单元格式 · 第 ${repair+1}/2 次`);
      }
    }

  };
  // Split only output failures. Permission, authentication and contract errors are never retried blindly.
  const adaptive=async(kind,field,values,extra={})=>{
    const splitKey=sha256(JSON.stringify([kind,field,values,extra]));
    const known=state.splitUnits?.includes(splitKey);
    try {
      if(known)throw Object.assign(new Error('恢复已拆分生成单元'),{codeCategory:'output_limit'});
      return await unit(kind,{...extra,[field]:values});
    }
    catch(error){
      if(signal.aborted || !canSplit(error))throw error;
      if(!known){state.recoveries++;state.splitUnits ||= [];state.splitUnits.push(splitKey);}
      state.split=true;await save(isOutputLimit(error)?'输出超限，正在缩小生成单元':'工具调用恢复未完成，正在缩小生成单元');
      if(values.length>1){
        const middle=Math.ceil(values.length/2);
        const left=await adaptive(kind,field,values.slice(0,middle),extra);if(!left)return null;
        const rightExtra=kind==='scenarios'?extra:{...extra,assembledFields:{...(extra.assembledFields || {}),...left[kind==='common'?'common':'scenario']}};
        const right=await adaptive(kind,field,values.slice(middle),rightExtra);if(!right)return null;
        return kind==='scenarios'?{scenarios:[...left.scenarios,...right.scenarios]}:{[kind==='common'?'common':'scenario']:{...left[kind==='common'?'common':'scenario'],...right[kind==='common'?'common':'scenario']}};
      }
      if(kind==='scenarios'){
        const result=await adaptive('scenario-fields','fields',scenarioFields,{scenarioId:values[0]});
        return result?{scenarios:[result.scenario]}:null;
      }
      if(!isOutputLimit(error))throw error;
      for(let recovery=1;recovery<=2;recovery++){
        await save(`正在自动恢复最小单元 · 第 ${recovery}/2 次`);
        try { return await unit(kind,{...extra,[field]:values,outputRecovery:recovery}); }
        catch(next){if(signal.aborted||!isOutputLimit(next))throw next;error=next;}
      }
      throw error;
    }
  };
  try {
    const draftCount=context.structureDraft?.scenarioPlans?.length || context.structureDraft?.scenarios?.length || 0;
    const large=context.documents.length>12 || JSON.stringify(context.analyses).length>24000 || draftCount>3;
    if(!forceSplit&&!large&&!state.split){
      await save('生成完整能力包');
      try {
        const output=await call('merge',`${generationVersion}-single-${fingerprint}`,{...context,recoveryStrategy:'split'});
        if(output){state.completed.single=output;await save('完整能力包生成完成，准备统一校验');}
        return output;
      }
      catch(error){if(signal.aborted||!canSplit(error))throw error;state.split=true;state.recoveries++;await save(isOutputLimit(error)?'输出超限，自动切换分件生成':'工具调用恢复未完成，自动切换分件生成');}
    }
    state.mode='parts';state.split=true;await save('统一生成提纲');
    const plan=state.plan || await unit('plan',{existingRouteIds:(context.existing?.scenarios?.routes || []).map(r=>r.id),existingScenarioIds:(context.existing?.scenarios?.scenarios || []).map(s=>s.id)});
    if(!plan)return null;
    if(context.expectedFeatureId&&context.expectedFeatureId!==plan.feature.id)throw new Error('生成提纲不能改变已确定的特性 ID');
    if(!context.existing&&!plan.scenarioPlans.length)throw new Error('新能力包生成提纲至少需要一个场景');
    state.plan=plan;
    state.sourceMap=registerConfirmedDocuments({featureId:plan.feature.id,entryPoints:structuredClone(context.existing?.scenarios?.entryPoints||[]),reviewDocuments:structuredClone(context.existing?.scenarios?.reviewDocuments||[])},context.documents);
    await save();
    const common=await adaptive('common','fields',commonFields);if(!common)return null;
    if(common.common.featureId!==plan.feature.id)throw new Error('公共结构特性 ID 与提纲不一致');
    const routeIds=(common.common.routes||[]).map(r=>r.id).sort();
    if(JSON.stringify(routeIds)!==JSON.stringify(plan.routePlans.map(r=>r.id).sort()))throw new Error('公共结构路由与统一提纲不一致');
    state.common=common.common;await save();
    const scenarios=[];
    for(let index=0;index<plan.scenarioPlans.length;index+=2){
      const part=await adaptive('scenarios','scenarioIds',plan.scenarioPlans.slice(index,index+2).map(s=>s.id));if(!part)return null;
      for(const scenario of part.scenarios){
        const planned=plan.scenarioPlans.find(p=>p.id===scenario.id);
        if(!planned || scenario.route!==planned.route)throw new Error('场景路由与统一提纲不一致：'+scenario.id);
        if(!Array.isArray(scenario.sources)||scenario.sources.some(id=>!state.sourceMap.entryPoints.some(e=>e.snapshotId===id)))throw new Error('场景引用未登记来源：'+scenario.id);
      }
      scenarios.push(...part.scenarios);
    }
    const routing=await unit('routing');if(!routing)return null;
    await save('分件组装完成，准备统一校验');
    return {feature:plan.feature,scenarios:{...common.common,entryPoints:state.sourceMap.entryPoints,reviewDocuments:state.sourceMap.reviewDocuments,scenarios},...routing};
  } catch(error){
    if(controller.signal.aborted && !parentSignal.aborted)throw new Error('能力包生成达到30分钟保护边界，已完成单元已保存，可继续当前阶段');
    throw error;
  } finally{clearTimeout(timer);}
}
