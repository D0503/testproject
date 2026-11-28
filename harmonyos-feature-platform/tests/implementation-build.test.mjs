import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {compileImplementation,isImplementationCompileError} from '../lib/implementation-build.mjs';

for (const [name,result,repairable] of [
  ['ArkTS编译失败',{exitCode:255,failedStage:'hvigor build',stdout:'ERROR: 10605038 ArkTS Compiler Error\narkts-no-untyped-obj-literals'},true],
  ['module配置Schema失败',{exitCode:255,failedStage:'hvigor build',stdout:"module.json5 Schema validation failed: missingProperty: deliveryWithInstall"},true],
  ['AppScope配置Schema失败',{exitCode:255,failedStage:'hvigor build',stdout:"/demo/AppScope/app.json5 must have required property icon"},true],
  ['构建配置枚举失败',{exitCode:255,failedStage:'hvigor build',stdout:"build-profile.json5 allowedValues: [1.0,1.1]"},true],
  ['同步依赖配置失败',{exitCode:255,failedStage:'hvigor sync',stdout:"module.json5 Schema missingProperty"},false],
  ['依赖下载失败',{exitCode:1,failedStage:'ohpm install',stdout:'network error'},false],
  ['签名环境失败',{exitCode:255,failedStage:'hvigor build',stdout:'Signing material missing'},false],
  ['构建锁冲突',{exitCode:null,failedStage:null,stdout:'工程存在构建锁'},false],
]) test(name+'保留日志且不允许实施完成',async t=>{
  const workspace=await mkdtemp(path.join(os.tmpdir(),'implementation-build-'));t.after(()=>rm(workspace,{recursive:true,force:true}));
  let calls=0;
  await assert.rejects(compileImplementation({project:workspace,workspace,runScript:async(script,args,options)=>{
    calls++;assert.ok(script.endsWith('lib/implementation-build.mjs'));assert.equal(options.platform,true);
    const request=JSON.parse(await readFile(args[0],'utf8'));
    await writeFile(path.join(request.directory,'build.log'),result.stdout);
    await writeFile(path.join(request.directory,'result.json'),JSON.stringify(result));
  }}),error=>{assert.equal(error.implementationCompile,repairable);assert.match(error.message,/不能进入设备验证/);return true;});
  assert.equal(calls,1);assert.equal(isImplementationCompileError(result),repairable);
});

test('真实构建通过后返回可检查点化的报告及日志',async t=>{
  const workspace=await mkdtemp(path.join(os.tmpdir(),'implementation-build-'));t.after(()=>rm(workspace,{recursive:true,force:true}));
  const result=await compileImplementation({project:workspace,workspace,runScript:async(_,args)=>{
    const {directory}=JSON.parse(await readFile(args[0],'utf8'));
    await writeFile(path.join(directory,'result.json'),JSON.stringify({exitCode:0,stdout:'BUILD SUCCESSFUL'}));
    await writeFile(path.join(directory,'build.log'),'BUILD SUCCESSFUL');
  }});
  assert.equal(JSON.parse(await readFile(result.report,'utf8')).exitCode,0);
  assert.equal(await readFile(result.log,'utf8'),'BUILD SUCCESSFUL');
});

import {validateStage} from '../lib/workflow.mjs';
import {mkdir} from 'node:fs/promises';
for(const mode of ['success','compile-failure','static-failure']) test('生产实施门禁 '+mode+'：七场景校验后共享一次构建',async t=>{
  const workspace=await mkdtemp(path.join(os.tmpdir(),'implementation-workflow-'));t.after(()=>rm(workspace,{recursive:true,force:true}));
  const project=path.join(workspace,'demo'),engineRoot=path.join(workspace,'engine');
  await mkdir(project);await mkdir(path.join(engineRoot,'scripts'),{recursive:true});
  await writeFile(path.join(project,'build-profile.json5'),'{app:{products:[{name:"default"}]}}');
  await writeFile(path.join(engineRoot,'scripts/validate-implementation.mjs'),`export async function validateImplementation(){return {valid:${mode!=='static-failure'},errors:['source mismatch']}}`);
  const scenarios=Array.from({length:7},(_,index)=>'S'+index),baselines=[],implementations=[],criteriaPaths={};
  for(const id of scenarios){
    for(const [kind,list] of [['baseline',baselines],['implementation',implementations]]){
      const file=path.join(workspace,kind+'-'+id+'.json');await writeFile(file,'{}');list.push({scenarioId:id,path:file});
    }
    const file=path.join(workspace,'criteria-'+id+'.json');await writeFile(file,'{}');criteriaPaths[id]=file;
  }
  let builds=0;
  const check=validateStage({task:{target:'demo',scenarios},stage:{id:'implement'},workspace,delivery:workspace,engineRoot,
    previous:{criteria:{criteriaPaths},freeze:{frozenDirectory:workspace}},data:{project,baselines,implementations},
    runScript:async(_,args)=>{
      builds++;const {directory}=JSON.parse(await readFile(args[0],'utf8'));
      const result={exitCode:mode==='compile-failure'?255:0,failedStage:mode==='compile-failure'?'hvigor build':null,stdout:'ArkTS Compiler Error'};
      await writeFile(path.join(directory,'build.log'),result.stdout);await writeFile(path.join(directory,'result.json'),JSON.stringify(result));
    }});
  if(mode==='success'){
    const checked=await check;
    assert.ok(checked.outputs.some(output=>output.path===checked.data.compilation.report));
    assert.ok(checked.outputs.some(output=>output.path===checked.data.compilation.log));
  } else await assert.rejects(check,error=>mode==='compile-failure'?error.implementationCompile:/实施门禁失败/.test(error.message));
  assert.equal(builds,mode==='static-failure'?0:1);
});
