import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,realpath,symlink} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {validateStage,checkpointOutputs,checkCheckpoint} from '../lib/workflow.mjs';
import {validateOutputs} from '../lib/report-validation.mjs';
import {acquireProjectAccess} from '../lib/project-access.mjs';
import {createDeliveryPackage} from '../lib/delivery.mjs';
import {createStore} from '../lib/store.mjs';
import {createVerificationPreparation,signingManifestPath} from '../lib/verification-preparation.mjs';
import {checkVerificationSettings} from '../lib/verification-settings.mjs';
import {signingIdentity} from '../engine/scripts/lib/signing-build.mjs';
const engineRoot=path.resolve('engine');
const hash=content=>createHash('sha256').update(content).digest('hex');
async function fixture(t) {
  const root=await realpath(await mkdtemp(path.join(os.tmpdir(),'multi-demo-')));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const delivery=path.join(root,'delivery'),workspace=path.join(root,'workspace'),shim=path.join(root,'engine');
  await mkdir(delivery);await mkdir(workspace);await mkdir(path.join(shim,'scripts'),{recursive:true});
  await writeFile(path.join(shim,'scripts/validate-implementation.mjs'),`export async function validateImplementation({project,baseline,criteria}) {return {valid:project===baseline.projectRoot&&criteria.id===baseline.scenarioId,errors:['wrong project']}}`);
  const scenarios=['IL-S001','IL-S002','IL-S003'];
  const baselines=[],implementations=[],criteriaPaths={},demos=[];
  for (let i=0;i<2;i++) {
    const demoId='D0'+(i+1),project=path.join(delivery,demoId),scenarioIds=i===0?scenarios.slice(0,2):scenarios.slice(2);
    await mkdir(project);await writeFile(path.join(project,'build-profile.json5'),'{app:{products:[{name:"default"}],signingConfigs:[]}}');
    await writeFile(path.join(project,'source.ets'),demoId+' source');
    demos.push({demoId,project,scenarioIds,reason:i?'依赖版本冲突':'生命周期与另一个工程无法共存'});
    for (const scenarioId of scenarioIds) {
      for (const [type,entries] of [['baseline',baselines],['implementation',implementations]]) {
        const file=path.join(workspace,type+'-'+scenarioId+'.json');
        await writeFile(file,JSON.stringify({projectRoot:project,scenarioId}));entries.push({scenarioId,path:file});
      }
      const file=path.join(workspace,'criteria-'+scenarioId+'.json');await writeFile(file,JSON.stringify({id:scenarioId}));criteriaPaths[scenarioId]=file;
    }
  }
  return {root,delivery,workspace,shim,demos,scenarios,baselines,implementations,criteriaPaths};
}
async function implement(f,failSecond=false,data={demos:f.demos,baselines:f.baselines,implementations:f.implementations}) {
  const builds=[];
  const promise=validateStage({task:{mode:'development',feature:'immersive-light',target:'demo',scenarios:f.scenarios},stage:{id:'implement'},
    workspace:f.workspace,delivery:f.delivery,engineRoot:f.shim,previous:{criteria:{criteriaPaths:f.criteriaPaths},freeze:{frozenDirectory:f.root}},data,
    runScript:async(_,args)=>{
      const request=JSON.parse(await readFile(args[0],'utf8'));builds.push(request);
      await writeFile(path.join(request.directory,'result.json'),JSON.stringify({exitCode:failSecond&&builds.length===2?1:0,stdout:'environment failure'}));
      await writeFile(path.join(request.directory,'build.log'),request.project);
    }});
  return {promise,builds};
}
test('两个 Demo 分别校验和编译，错误映射不进入编译，第二工程构建失败阻断实施',async t=>{
  const f=await fixture(t),{promise,builds}=await implement(f),checked=await promise;
  assert.equal(builds.length,2);assert.equal(checked.data.demos.length,2);
  assert.notEqual(builds[0].directory,builds[1].directory);assert.notEqual(builds[0].outputDirectory,builds[1].outputDirectory);
  assert.equal(builds[0].outputDirectory,path.join(f.delivery,'verification','D01'));
  for (const demo of checked.data.demos) {
    assert.equal(await readFile(demo.compilation.log,'utf8'),demo.project);
    assert.ok(checked.outputs.some(output=>output.path===demo.signingBaselinePath));
  }
  await checkCheckpoint({name:'实施',outputs:checked.outputs});
  for (const mutate of [
    ds=>ds[1].scenarioIds.push('IL-S001'), ds=>ds[1].scenarioIds=[], ds=>ds[1].scenarioIds=['unknown'],
    ds=>ds[1].reason='', ds=>ds[1].demoId='D03', ds=>ds[1].project=ds[0].project,
    ds=>ds[1].project=f.workspace,
  ]) {
    const demos=structuredClone(f.demos);mutate(demos);
    const failed=await implement(f,false,{demos,baselines:f.baselines,implementations:f.implementations});
    await assert.rejects(failed.promise);assert.equal(failed.builds.length,0);
  }
  const failed=await implement(f,true);await assert.rejects(failed.promise,/未通过/);assert.equal(failed.builds.length,2);
});
test('分工程报告全覆盖且拒绝跨 Demo 代用，交付包包含两个工程及场景映射',async t=>{
  const f=await fixture(t),reports=[];
  for (const demo of f.demos) {
    const file=path.join(f.delivery,demo.demoId,'report.json');
    await writeFile(file,JSON.stringify({reports:demo.scenarioIds.map(scenarioId=>({input:{project:demo.project},capabilityPackage:{featureId:'immersive-light',scenarioId}}))}));
    await writeFile(file.slice(0,-5)+'.md','# '+demo.demoId);reports.push({path:file,type:'development'});
  }
  const task={id:'HE-multi',mode:'development',target:'demo',feature:'immersive-light',scenarios:f.scenarios,delivery:f.delivery,
    context:{implement:{project:f.demos[0].project,demos:f.demos}}};
  const result={status:'completed',summary:'complete',featureId:task.feature,reports};
  const artifacts=await validateOutputs({task,result,engineRoot,delivery:f.delivery,validateContract:false});
  const archive=await createDeliveryPackage({task,artifacts});
  const bytes=await readFile(archive.path);const entries=new Map();let offset=0;
  while (bytes.readUInt32LE(offset)===0x04034b50) {
    const size=bytes.readUInt32LE(offset+18),length=bytes.readUInt16LE(offset+26),extra=bytes.readUInt16LE(offset+28),start=offset+30+length+extra;
    entries.set(bytes.subarray(offset+30,offset+30+length).toString(),bytes.subarray(start,start+size));offset=start+size;
  }
  assert.equal(entries.get('demo/D01/source.ets').toString(),'D01 source');assert.equal(entries.get('demo/D02/source.ets').toString(),'D02 source');
  const manifest=JSON.parse(entries.get('manifest.json'));assert.deepEqual(manifest.demos[1].scenarioIds,['IL-S003']);assert.match(manifest.demos[1].reason,/依赖/);
  const wrong=JSON.parse(await readFile(reports[1].path,'utf8'));wrong.reports[0].input.project=f.demos[0].project;
  await writeFile(reports[1].path,JSON.stringify(wrong));
  await assert.rejects(validateOutputs({task,result,engineRoot,delivery:f.delivery,validateContract:false}),/所属 Demo/);
});
test('多工程签名分别登记基线，失败可重试，第二工程占用和签名失效也会阻断',async t=>{
  const f=await fixture(t),store=await createStore(path.join(f.root,'data'));t.after(()=>store.close());
  const stages=[{id:'implement',outputs:[]}];const baselinePaths=Object.fromEntries(f.baselines.map(item=>[item.scenarioId,item.path]));
  for (const demo of f.demos) {
    const content=await readFile(path.join(demo.project,'build-profile.json5'),'utf8');
    demo.signingBaselinePath=path.join(f.workspace,demo.demoId+'-profile.json');
    await writeFile(demo.signingBaselinePath,JSON.stringify({project:demo.project,content,sha256:hash(content)}));
  }
  stages[0].outputs=await checkpointOutputs([...Object.values(baselinePaths),...f.demos.map(d=>d.signingBaselinePath)],[f.root]);
  const task={id:'HE-multi',mode:'development',target:'demo',status:'waiting',scenarios:f.scenarios,stages,
    context:{implement:{project:f.demos[0].project,demos:f.demos,baselines:baselinePaths}}};
  await store.update(s=>{s.tasks=[task];});
  const environment={ok:true,effective:{},tools:{}};
  const service=createVerificationPreparation({store,dataRoot:path.join(f.root,'data'),environmentInspector:async()=>environment,commandRunner:async()=>({stdout:'chosen\n'})});
  const session=await service.createSigningWorkspace(task.id);assert.equal(session.projects.length,2);
  const other={id:'other',context:{implement:{project:f.demos[1].project}}};
  await assert.rejects(acquireProjectAccess({tasks:[store.read().tasks[0],other]},other,'execution'),/准备签名/);
  for (const demo of f.demos) {
    const material={};
    for (const [key,file] of [['certpath','cert.cer'],['storeFile','key.p12'],['profile','profile.p7b']]) {
      material[key]=path.join(f.root,demo.demoId+'-'+file);await writeFile(material[key],demo.demoId);
    }
    const profile={app:{products:[{name:'default',signingConfig:'signed'}],signingConfigs:[{name:'signed',material}]}};
    if(demo.demoId==='D01')await writeFile(path.join(demo.project,'build-profile.json5'),JSON.stringify(profile));
    demo.signedProfile=profile;
  }
  await assert.rejects(service.save(task.id,{kind:'real-device',selectionId:'chosen',confirmSigning:true}),/尚未配置签名/);
  await checkCheckpoint({...store.read().tasks[0].stages[0],name:'实施'});
  await writeFile(path.join(f.demos[1].project,'build-profile.json5'),JSON.stringify(f.demos[1].signedProfile));
  const saved=await service.save(task.id,{kind:'real-device',selectionId:'chosen',confirmSigning:true});
  assert.equal(saved.signingByDemo.D01.status,'configured');assert.equal(saved.signingByDemo.D02.status,'configured');
  const current=store.read().tasks[0];await checkCheckpoint({...current.stages[0],name:'实施'});
  for (const demo of f.demos) for (const id of demo.scenarioIds) {
    const baseline=JSON.parse(await readFile(baselinePaths[id],'utf8'));assert.equal(baseline.projectRoot,demo.project);assert.equal(baseline.environmentChanges.length,1);
    assert.ok(await signingIdentity(signingManifestPath(path.join(f.root,'data'),task.id,demo.demoId)));
  }
  const previousManifests=process.env.HARMONY_SIGNING_MANIFESTS,previousManifest=process.env.HARMONY_SIGNING_MANIFEST;
  t.after(()=>{
    if(previousManifests===undefined)delete process.env.HARMONY_SIGNING_MANIFESTS;else process.env.HARMONY_SIGNING_MANIFESTS=previousManifests;
    if(previousManifest===undefined)delete process.env.HARMONY_SIGNING_MANIFEST;else process.env.HARMONY_SIGNING_MANIFEST=previousManifest;
  });
  delete process.env.HARMONY_SIGNING_MANIFEST;
  process.env.HARMONY_SIGNING_MANIFESTS=JSON.stringify(Object.fromEntries(f.demos.map(demo=>[demo.project,signingManifestPath(path.join(f.root,'data'),task.id,demo.demoId)])));
  assert.equal((await signingIdentity(undefined,f.demos[0].project)).fingerprint,saved.signingByDemo.D01.fingerprint);
  const alias=path.join(f.root,'second-project-alias');await symlink(f.demos[1].project,alias,'dir');
  assert.equal((await signingIdentity(undefined,alias)).fingerprint,saved.signingByDemo.D02.fingerprint);
  const deps={environmentInspector:async()=>environment,deviceLister:async()=>({candidates:[{serial:'chosen'}]})};
  assert.equal((await checkVerificationSettings(current,{},path.join(f.root,'data'),deps)).ok,true);
  await writeFile(f.demos[1].signedProfile.app.signingConfigs[0].material.certpath,'changed');
  assert.equal((await checkVerificationSettings(current,{},path.join(f.root,'data'),deps)).ok,false);
});
