import {checkVerificationSettings} from '../lib/verification-settings.mjs';
import {validateDemoSource} from '../engine/scripts/validate-demo-source.mjs';
import JSON5 from 'json5';
import {captureFileBaseline, compareFileBaseline} from '../engine/scripts/snapshot-project-files.mjs';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, writeFile, rm, stat, symlink} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../lib/store.mjs';
import {devecoEnvironment} from '../lib/deveco-environment.mjs';
import {createVerificationPreparation, signingManifestPath} from '../lib/verification-preparation.mjs';
import {inspectSigning, signingIdentity} from '../engine/scripts/lib/signing-build.mjs';
import {runHvigorBuild} from '../engine/scripts/lib/hvigor-build.mjs';
import {buildFingerprint} from '../engine/scripts/variant-build-decision.mjs';
import {listConnectedDevices} from '../engine/scripts/list-connected-devices.mjs';
import {createDeliveryDirectory} from '../lib/output-paths.mjs';
import {checkpointOutputs, checkCheckpoint, revalidateImplementationCheckpoint} from '../lib/workflow.mjs';
import {addProductSigningReference} from '../lib/product-signing.mjs';
const execute = promisify(execFile);

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'verification-preparation-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const project = path.join(root, '工程'), sdk = path.join(root, 'sdk');
  await mkdir(project);
  await mkdir(path.join(sdk, 'default/openharmony/toolchains'), {recursive:true});
  await writeFile(path.join(sdk, 'default/openharmony/toolchains', process.platform === 'win32' ? 'hdc.exe' : 'hdc'), 'fixture');
  const profile = '{ app: {products:[{name:"default",compileSdkVersion:26}],signingConfigs:[]},modules:[{name:"entry",srcPath:"entry"}]}';
  await writeFile(path.join(project, 'build-profile.json5'), profile);
  await mkdir(path.join(project, 'entry'));
  await writeFile(path.join(project, 'entry/source.ets'), 'unchanged code');
  const material = {certpath:'cert.cer',storeFile:'key.p12',profile:'app.p7b',keyPassword:'private-key-password',storePassword:'private-store-password'};
  for (const file of ['cert.cer','key.p12','app.p7b']) await writeFile(path.join(root,file), file);
  const source = path.join(root, 'signed-profile.json5');
  await writeFile(source, JSON.stringify({app:{signingConfigs:[{name:'default',type:'HarmonyOS',material}]}}));
  const store = await createStore(path.join(root,'data'));
  await store.update(s => {s.settings.sdk=sdk;s.settings.studio='/fixture/Studio';s.tasks=[{id:'HE-test',name:'中文任务名',mode:'development',status:'waiting',executionConfig:{model:'test/model',sdk:'old'}}];});
  await store.update(s=>{s.tasks[0].context={implement:{project}};});
  return {root, project, sdk, source, profile, store, dataRoot:path.join(root,'data')};
}

async function configure(f) {
  const profile=JSON5.parse(f.profile);
  const external=JSON.parse(await readFile(f.source,'utf8'));
  for(const key of ['certpath','storeFile','profile']) external.app.signingConfigs[0].material[key]=path.join(f.root,external.app.signingConfigs[0].material[key]);
  profile.app.signingConfigs=external.app.signingConfigs;
  profile.app.products[0].signingConfig='default';
  await writeFile(path.join(f.project,'build-profile.json5'),JSON.stringify(profile,null,2));
  return path.join(f.project,'build-profile.json5');
}

test('显式环境设置优先，开发目录使用稳定 ID，旧调用保留名称目录', async t => {
  const f=await fixture(t);
  assert.deepEqual(devecoEnvironment({sdk:'/new/sdk',studio:'/new/Studio'},{DEVECO_SDK_HOME:'/old',DEVECO_CLI_STUDIO_PATH:'/old'}), {DEVECO_SDK_HOME:'/new/sdk',DEVECO_CLI_STUDIO_PATH:'/new/Studio'});
  const directory = await createDeliveryDirectory(f.root,'中文任务',new Date('2026-10-22T00:00:00Z'),'HE-test');
  assert.equal(directory.label,path.join('tasks','HE-test','2026-10-22_080000'));
  await assert.rejects(createDeliveryDirectory(f.root,'name',new Date(),'../escape'),/ID/);
});

test('HDC 空设备、服务错误和去重设备有不同结果，命令含超时',async t=>{
  const f=await fixture(t), env={DEVECO_SDK_HOME:f.sdk,PATH:''};
  const one=await listConnectedDevices({env,commandRunner:async(command,args,options)=>{
    assert.deepEqual(args,['list','targets']);assert.equal(options.timeout,10000);return {stdout:'ABC123\nABC123\n',stderr:''};
  }});
  assert.equal(one.candidates.length,1);assert.equal(one.requiresUserSelection,true);
  const none=await listConnectedDevices({env,commandRunner:async()=>({stdout:'[Empty]\n'})});
  assert.equal(none.status,'none_connected');
  await assert.rejects(listConnectedDevices({env,commandRunner:async()=>({stdout:'Connect server failed'})}),/HDC 查询失败/);
});

test('签名准备返回原工程并记录配置前状态，不复制工程',async t=>{
  const f=await fixture(t);
  await f.store.update(s=>{s.tasks[0].context={implement:{project:f.project}};});
  const service=createVerificationPreparation(f);
  const workspace=await service.createSigningWorkspace('HE-test');
  assert.equal(workspace.project,f.project);
  assert.equal(await readFile(workspace.profile,'utf8'),f.profile);
  await configure(f);
  assert.notEqual(await readFile(workspace.profile,'utf8'),f.profile);
  assert.equal(f.store.read().tasks[0].preparationBusy,false);
});

test('准备操作需确认候选；真机检查签名，运行中禁止修改且状态不泄露材料',async t=>{
  const f=await fixture(t), calls=[];
  const service=createVerificationPreparation({...f,commandRunner:async(command,args,options)=>{calls.push(args);assert.equal(options.env.DEVECO_CLI_STUDIO_PATH,'/fixture/Studio');return {stdout:'ABC123\n'};},environmentInspector:async()=>({ok:true,effective:{studio:'/fixture/Studio'},buildVerified:false})});
  await assert.rejects(service.save('HE-test',{kind:'real-device',selectionId:'missing'}),/不在候选/);
  await assert.rejects(service.save('HE-test',{kind:'real-device',selectionId:'ABC123'}),/尚未配置签名/);
  await service.createSigningWorkspace('HE-test');
  const source=await configure(f);
  const saved=await service.save('HE-test',{kind:'real-device',selectionId:'ABC123'});
  assert.equal(saved.device.serial,'ABC123');assert.equal(saved.signing.status,'configured');
  const rechecked=await checkVerificationSettings(f.store.read().tasks[0],f.store.read().settings,f.dataRoot,{
    environmentInspector:async()=>saved.environment,
    deviceLister:async()=>({candidates:[{serial:'ABC123'}]}),
  });
  assert.equal(rechecked.ok,true);
  assert.doesNotMatch(JSON.stringify(f.store.read()),/private-key-password|private-store-password|key\.p12/);
  assert.equal(f.store.read().tasks[0].executionConfig.sdk,f.sdk);
  assert.ok((await stat(signingManifestPath(f.dataRoot,'HE-test'))).isFile());
  await f.store.update(s=>{s.tasks[0].status='running';});
  await assert.rejects(service.save('HE-test',{kind:'build-only'}),/暂停任务/);
});

test('模拟器按用户确认的名称启动并交叉确认 serial；仅构建不启动设备',async t=>{
  const f=await fixture(t);let running=false;const calls=[];
  const service=createVerificationPreparation({...f,environmentInspector:async()=>({ok:true}),commandRunner:async(command,args)=>{
    calls.push(args);
    if(args[0]==='emulator'&&args[1]==='start'){assert.equal(args[2],'Phone');running=true;return {stdout:''};}
    if(args[0]==='emulator')return {stdout:JSON.stringify([{name:'Phone',status:running?'running':'stopped',serial:running?'emu-1':null}])};
    return {stdout:'emu-1\n'};
  }});
  const listed=await service.inspect('HE-test','emulator');assert.equal(listed.candidates[0].running,false);assert.equal(running,false);
  const saved=await service.save('HE-test',{kind:'emulator',selectionId:'Phone'});
  assert.equal(saved.device.serial,'emu-1');assert.equal(saved.signing.status,'check_on_install');
  calls.length=0;await service.save('HE-test',{kind:'build-only'});assert.equal(calls.length,0);
});

test('签名直接在原工程构建，日志脱敏且材料变化使确认和缓存失效',async t=>{
  const f=await fixture(t), source=await configure(f), inspected=await inspectSigning(source,'default');
  const manifest=path.join(f.root,'manifest.json');
  await writeFile(manifest,JSON.stringify({source,direct:true,name:'default',fingerprint:inspected.fingerprint}));
  const old=process.env.HARMONY_SIGNING_MANIFEST;
  delete process.env.HARMONY_SIGNING_MANIFEST;
  const unconfirmedFingerprint=await buildFingerprint(f.project,'toolchain');
  process.env.HARMONY_SIGNING_MANIFEST=manifest;
  t.after(()=>{if(old===undefined)delete process.env.HARMONY_SIGNING_MANIFEST;else process.env.HARMONY_SIGNING_MANIFEST=old;});
  const sourceCheck=await validateDemoSource(f.project);
  assert.equal(sourceCheck.violations.some(item=>item.path==='build-profile.json5'),false);
  let isolated;
  const result=await runHvigorBuild(f.project,{product:'default',buildMode:'debug',modules:[{name:'entry',path:'entry',type:'entry'}]}, {
    tools:{node:process.execPath,ohpm:'fixture-ohpm',hvigor:'fixture-hvigor',env:process.env},
    runner:async(stage,cwd)=>{
      isolated=cwd;assert.equal(cwd,f.project);
      const profile=JSON.parse(await readFile(path.join(cwd,'build-profile.json5'),'utf8'));
      assert.equal(profile.app.products[0].signingConfig,'default');
      await mkdir(path.join(cwd,'entry/build'),{recursive:true});await writeFile(path.join(cwd,'entry/build/app.hap'),'signed-hap');
      return {exitCode:0,stdout:'private-key-password private-store-password',stderr:''};
    },
  });
  assert.equal(result.exitCode,0);assert.doesNotMatch(result.stdout,/private-key-password|private-store-password/);
  assert.equal(JSON.parse(await readFile(path.join(f.project,'build-profile.json5'),'utf8')).app.products[0].signingConfig,'default');
  assert.equal(await readFile(path.join(f.project,'entry/source.ets'),'utf8'),'unchanged code');
  assert.equal(await readFile(path.join(f.project,'entry/build/app.hap'),'utf8'),'signed-hap');
  assert.equal(isolated,f.project);
  const first=await buildFingerprint(f.project,'toolchain');
  assert.equal(first,unconfirmedFingerprint,'签名确认只登记已有配置，不使相同工程的成功构建失效');
  await writeFile(path.join(f.root,'cert.cer'),'changed cert');
  await assert.rejects(signingIdentity(manifest),/已变化/);
  const updated=await inspectSigning(source,'default');await writeFile(manifest,JSON.stringify({source,direct:true,name:'default',fingerprint:updated.fingerprint}));
  assert.notEqual(await buildFingerprint(f.project,'toolchain'),first);
});

test('当前验证入口在设备操作前校验平台确认，仅构建模式拒绝设备操作',async t=>{
  const f=await fixture(t), script=new URL('../engine/scripts/verify-development.mjs',import.meta.url).pathname;
  await assert.rejects(execute(process.execPath,[script,'--project',f.project,'--goal','应用级开启后关闭沉浸光感','--execute-run','--device','ABC123','--device-type','real-device'],{
    env:{...process.env,HARMONY_SIGNING_MANIFEST:'',HARMONY_VERIFICATION_CONTEXT:JSON.stringify({kind:'build-only',serial:null})},
  }),error=>{
    assert.match(error.stderr,/已确认的验证环境不一致/);assert.equal(error.stdout,'');return true;
  });
});

test('原工程签名构建失败保留工程且日志脱敏',async t=>{
  const f=await fixture(t), source=await configure(f), inspected=await inspectSigning(source,'default');
  const manifest=path.join(f.root,'manifest.json');
  await writeFile(manifest,JSON.stringify({source,direct:true,name:'default',fingerprint:inspected.fingerprint}));
  const old=process.env.HARMONY_SIGNING_MANIFEST;process.env.HARMONY_SIGNING_MANIFEST=manifest;
  t.after(()=>{if(old===undefined)delete process.env.HARMONY_SIGNING_MANIFEST;else process.env.HARMONY_SIGNING_MANIFEST=old;});
  let copy;
  const result=await runHvigorBuild(f.project,{product:'default',buildMode:'debug',modules:[{name:'entry',path:'entry',type:'entry'}]}, {
    tools:{node:process.execPath,ohpm:'fixture-ohpm',hvigor:'fixture-hvigor',env:process.env},runner:async(stage,cwd)=>{copy=cwd;return {exitCode:8,stdout:'private-key-password',stderr:''};},
  });
  assert.equal(result.exitCode,8);assert.doesNotMatch(result.stdout,/private-key-password/);
  assert.equal(JSON.parse(await readFile(path.join(f.project,'build-profile.json5'),'utf8')).app.products[0].signingConfig,'default');
  assert.equal(copy,f.project);await assert.rejects(stat(path.join(f.project,'entry/build')),/ENOENT/);
});

test('签名确认拒绝源码、非签名配置及新增文件变化，基线只更新签名',async t=>{
  const f=await fixture(t);
  const baseline=await captureFileBaseline(f.project,['build-profile.json5','entry/source.ets']);
  const file=path.join(f.root,'baseline.json');
  await writeFile(file,JSON.stringify(baseline));
  await f.store.update(s=>{s.tasks[0].context.implement.baselines={A:file,B:file};});
  const outputs = await checkpointOutputs([file], [f.root]);
  await f.store.update(s=>{s.tasks[0].stages=[{id:'implement',name:'代码实施',status:'completed',outputs}];});
  // Development changes must survive a later environment-baseline update.
  await writeFile(path.join(f.project,'entry/source.ets'),'implemented code');
  const service=createVerificationPreparation({...f,environmentInspector:async()=>({ok:true})});
  await service.createSigningWorkspace('HE-test');
  const source=await configure(f);
  await writeFile(path.join(f.project,'entry/source.ets'),'unexpected code');
  const input={kind:'build-only',confirmSigning:true};
  await assert.rejects(service.save('HE-test',input),/非签名文件/);
  assert.equal(await readFile(file,'utf8'),JSON.stringify(baseline));
  await writeFile(path.join(f.project,'entry/source.ets'),'implemented code');
  const profile=JSON.parse(await readFile(source,'utf8'));
  profile.app.products[0].compileSdkVersion=99;
  await writeFile(source,JSON.stringify(profile));
  await assert.rejects(service.save('HE-test',input),/非签名配置/);
  profile.app.products[0].compileSdkVersion=26;
  await writeFile(source,JSON.stringify(profile));
  await writeFile(path.join(f.project,'unexpected.ets'),'extra');
  await assert.rejects(service.save('HE-test',input),/非签名文件/);
  await rm(path.join(f.project,'unexpected.ets'));
  await service.save('HE-test',input);
  const updated=JSON.parse(await readFile(file,'utf8'));
  assert.equal(updated.files.find(f=>f.path==='entry/source.ets').content,'unchanged code');
  assert.equal(updated.environmentChanges.length,1);
  assert.deepEqual(updated.files,baseline.files);
  const comparison=await compareFileBaseline(updated);
  assert.equal(comparison.changes.find(f=>f.path==='build-profile.json5').status,'unchanged');
  assert.equal(comparison.changes.find(f=>f.path==='entry/source.ets').status,'modified');
  await checkCheckpoint(f.store.read().tasks[0].stages[0]);
  assert.notEqual(f.store.read().tasks[0].stages[0].outputs[0].sha256,outputs[0].sha256);
  await service.save('HE-test',input);
  await checkCheckpoint(f.store.read().tasks[0].stages[0]);
});

test('签名不能给已经被改写的实施基线刷新检查点', async t => {
  const f=await fixture(t), file=path.join(f.root,'baseline.json');
  await writeFile(file,JSON.stringify(await captureFileBaseline(f.project,['entry/source.ets'])));
  const outputs=await checkpointOutputs([file],[f.root]);
  await f.store.update(s=>{
    s.tasks[0].context.implement.baselines={A:file};
    s.tasks[0].stages=[{id:'implement',name:'代码实施',status:'completed',outputs}];
  });
  const service=createVerificationPreparation({...f,environmentInspector:async()=>({ok:true})});
  await service.createSigningWorkspace('HE-test');
  await configure(f);
  const baseline=JSON.parse(await readFile(file));
  baseline.files[0].content='tampered';
  await writeFile(file,JSON.stringify(baseline));
  await assert.rejects(service.save('HE-test',{kind:'build-only',confirmSigning:true}),/实施基线已变化/);
  assert.deepEqual(f.store.read().tasks[0].stages[0].outputs,outputs);
  assert.equal(f.store.read().tasks[0].verificationPreparation,undefined);
});

test('恢复实施检查点必须通过实施门禁，前序产物变化不能被重新接纳', async t => {
  const f=await fixture(t), file=path.join(f.root,'criteria.json');
  await writeFile(file,'original criteria');
  const previous={id:'criteria',name:'判据提取',status:'completed',outputs:await checkpointOutputs([file],[f.root])};
  const baseline=path.join(f.root,'baseline.json');
  await writeFile(baseline,JSON.stringify({files:[]}));
  const outputs=await checkpointOutputs([baseline],[f.root]);
  const implementation={id:'implement',status:'completed',outputs};
  const task={mode:'development',stages:[previous,implementation],workspace:f.root,delivery:f.root,
    context:{implement:{project:f.project,baselines:{A:baseline},implementations:{A:'record'}}}};
  let calls=0;
  const reject=async context=>{
    calls++;
    assert.deepEqual(context.data.baselines,[{scenarioId:'A',path:baseline}]);
    throw new Error('实施门禁失败：变更未登记');
  };
  await assert.rejects(revalidateImplementationCheckpoint(task,reject),/变更未登记/);
  assert.deepEqual(implementation.outputs,outputs);
  const refreshed=[{path:'checked',sha256:'new'}];
  assert.deepEqual(await revalidateImplementationCheckpoint(task,async()=>({outputs:refreshed})),{outputs:refreshed});
  await writeFile(baseline,JSON.stringify({files:[],environmentChanges:[{type:'signing'}]}));
  await assert.rejects(revalidateImplementationCheckpoint(task,reject),/实施原始基线已变化/);
  await writeFile(baseline,JSON.stringify({files:[{content:'tampered'}],environmentChanges:[{type:'signing'}]}));
  await assert.rejects(revalidateImplementationCheckpoint(task,reject),/实施原始基线已变化/);
  await writeFile(file,'changed criteria');
  await assert.rejects(revalidateImplementationCheckpoint(task,reject),/判据提取.*产物已变化/);
  assert.equal(calls,1);
});

test('已有有效签名可直接接入，不改工程或实施基线；拒绝外部配置',async t=>{
  const f=await fixture(t),service=createVerificationPreparation({...f,environmentInspector:async()=>({ok:true})});
  await assert.rejects(service.save('HE-test',{kind:'build-only',signingSource:f.source,signingName:'default'}),/不接受外部/);
  const source=await configure(f);
  const baseline=path.join(f.root,'baseline.json');
  await writeFile(baseline,JSON.stringify(await captureFileBaseline(f.project,['build-profile.json5','entry/source.ets'])));
  await f.store.update(s=>{s.tasks[0].context.implement.baselines={A:baseline};});
  const beforeProfile=await readFile(source,'utf8'), beforeBaseline=await readFile(baseline,'utf8');
  const snapshot=path.join(f.root,'implemented-profile.json');
  await writeFile(snapshot,JSON.stringify({project:f.project,content:beforeProfile,sha256:createHash('sha256').update(beforeProfile).digest('hex')}));
  const outputs=await checkpointOutputs([baseline,snapshot],[f.root]);
  await f.store.update(s=>{s.tasks[0].context.implement.signingBaselinePath=snapshot;
    s.tasks[0].stages=[{id:'implement',status:'completed',outputs}];});
  const saved=await service.save('HE-test',{kind:'build-only'});
  assert.equal(saved.signing.status,'configured');
  assert.equal(await readFile(source,'utf8'),beforeProfile);
  assert.equal(await readFile(baseline,'utf8'),beforeBaseline);
  await checkCheckpoint(f.store.read().tasks[0].stages[0]);
  await assert.rejects(stat(path.join(f.dataRoot,'verification','HE-test','signing-before.json')),/ENOENT/);
  assert.equal((await signingIdentity(signingManifestPath(f.dataRoot,'HE-test'))).fingerprint,saved.signing.fingerprint);
  assert.doesNotMatch(JSON.stringify(f.store.read()),/private-key-password|private-store-password|key\.p12/);
});

test('直接接入签名仍拒绝缺失材料、无产品引用及实施后修改配置',async t=>{
  for(const reason of ['material','reference','changed']) {
    const f=await fixture(t),service=createVerificationPreparation({...f,environmentInspector:async()=>({ok:true})});
    if(reason==='changed') {
      const snapshot=path.join(f.root,'implemented-profile.json');
      await writeFile(snapshot,JSON.stringify({project:f.project,content:f.profile,sha256:createHash('sha256').update(f.profile).digest('hex')}));
      const outputs=await checkpointOutputs([snapshot],[f.root]);
      await f.store.update(s=>{s.tasks[0].context.implement.signingBaselinePath=snapshot;
        s.tasks[0].stages=[{id:'implement',status:'completed',outputs}];});
    }
    const source=await configure(f),profile=JSON.parse(await readFile(source,'utf8'));
    if(reason==='material')profile.app.signingConfigs[0].material.certpath='missing.cer';
    if(reason==='reference')delete profile.app.products[0].signingConfig;
    const content=JSON.stringify(profile);await writeFile(source,content);
    await assert.rejects(service.save('HE-test',{kind:'build-only'}),reason==='material'?/ENOENT/:/准备原工程签名/);
    assert.equal(await readFile(source,'utf8'),content);
    assert.equal(f.store.read().tasks[0].verificationPreparation,undefined);
    assert.equal(f.store.read().tasks[0].preparationBusy,false);
  }
});

test('从构建目标的签名引用识别自定义名称，多套签名不依赖数组顺序，保存后自动复用',async t=>{
  const f=await fixture(t);
  const service=createVerificationPreparation({...f,environmentInspector:async()=>({ok:true})});
  await service.createSigningWorkspace('HE-test');
  const source=await configure(f),profile=JSON.parse(await readFile(source,'utf8'));
  profile.app.signingConfigs[0].name='local-custom';
  profile.app.signingConfigs.unshift({name:'unused',material:{}});
  profile.app.products[0].signingConfig='local-custom';
  await writeFile(source,JSON.stringify(profile));
  const saved=await service.save('HE-test',{kind:'build-only',confirmSigning:true});
  assert.equal(saved.signing.status,'configured');
  const manifest=JSON.parse(await readFile(signingManifestPath(f.dataRoot,'HE-test'),'utf8'));
  assert.equal(manifest.source,source);assert.equal(manifest.name,'local-custom');assert.equal(manifest.product,'default');
  const reused=await service.save('HE-test',{kind:'build-only'});
  assert.equal(reused.signing.fingerprint,saved.signing.fingerprint);
  await writeFile(path.join(f.root,'cert.cer'),'changed');
  await assert.rejects(service.save('HE-test',{kind:'build-only'}),/已变化/);
});

test('DevEco 只生成唯一签名材料时自动补齐首个产品引用，保留注释并同步检查点和指纹',async t=>{
  const f=await fixture(t);
  const original=JSON5.parse(f.profile);
  original.app.products.push({name:'other',compileSdkVersion:26});
  f.profile=JSON.stringify(original);
  const source=path.join(f.project,'build-profile.json5');
  await writeFile(source,f.profile);
  const baselineFile=path.join(f.root,'baseline.json');
  await writeFile(baselineFile,JSON.stringify(await captureFileBaseline(f.project,['build-profile.json5','entry/source.ets'])));
  const outputs=await checkpointOutputs([baselineFile],[f.root]);
  await f.store.update(s=>{
    s.tasks[0].context.implement.baselines={A:baselineFile};
    s.tasks[0].stages=[{id:'implement',name:'代码实施',status:'completed',outputs}];
  });
  const service=createVerificationPreparation({...f,environmentInspector:async()=>({ok:true}),
    commandRunner:async()=>({stdout:'ABC123\n'})});
  await service.createSigningWorkspace('HE-test');
  await configure(f);
  const profile=JSON.parse(await readFile(source,'utf8'));
  delete profile.app.products[0].signingConfig;
  profile.app.signingConfigs[0].name='custom-local';
  const unsigned=JSON.stringify(profile,null,2).replace('"products": [','"products": [\n // keep this comment');
  await writeFile(source,unsigned);
  const saved=await service.save('HE-test',{kind:'real-device',selectionId:'ABC123',confirmSigning:true});
  assert.equal(saved.signing.status,'configured');
  assert.equal(saved.signing.productReferenceAdded,true);
  const changed=await readFile(source,'utf8');
  const parsed=JSON5.parse(changed);
  assert.equal(parsed.app.products[0].signingConfig,'custom-local');
  assert.equal(parsed.app.products[1].signingConfig,undefined);
  assert.deepEqual(parsed.app.signingConfigs,profile.app.signingConfigs);
  assert.equal(changed.replace(' "signingConfig": "custom-local",',''),unsigned);
  await checkCheckpoint(f.store.read().tasks[0].stages[0]);
  const inspected=await signingIdentity(signingManifestPath(f.dataRoot,'HE-test'));
  assert.equal(inspected.fingerprint,saved.signing.fingerprint);
  assert.equal(JSON.parse(await readFile(baselineFile)).environmentChanges[0].sha256,
    (await checkpointOutputs([source],[f.root]))[0].sha256);
  const reused=await service.save('HE-test',{kind:'real-device',selectionId:'ABC123'});
  assert.equal(reused.signing.fingerprint,saved.signing.fingerprint);
  assert.equal(await readFile(source,'utf8'),changed);
});

test('自动关联前拒绝多套签名、无效材料及非签名源码变化，失败不改工程引用',async t=>{
  for(const reason of ['ambiguous','material','source']){
    const f=await fixture(t);
    const service=createVerificationPreparation({...f,environmentInspector:async()=>({ok:true})});
    await service.createSigningWorkspace('HE-test');
    const source=await configure(f),profile=JSON.parse(await readFile(source,'utf8'));
    delete profile.app.products[0].signingConfig;
    if(reason==='ambiguous')profile.app.signingConfigs.push({...profile.app.signingConfigs[0],name:'second'});
    if(reason==='material')profile.app.signingConfigs[0].material.certpath=path.join(f.root,'missing.cer');
    if(reason==='source')await writeFile(path.join(f.project,'entry/source.ets'),'unvalidated change');
    const content=JSON.stringify(profile);await writeFile(source,content);
    await assert.rejects(service.save('HE-test',{kind:'build-only',confirmSigning:true}),
      reason==='ambiguous'?/多套签名/:reason==='source'?/非签名文件/:/ENOENT/);
    assert.equal(await readFile(source,'utf8'),content);
    assert.equal(f.store.read().tasks[0].verificationPreparation,undefined);
    assert.equal(f.store.read().tasks[0].preparationBusy,false);
  }
});

test('签名引用最小编辑支持 JSON5 的空引用、注释和同名嵌套字段',()=>{
  const source=`{other:{app:{products:[{name:'decoy'}]}}, /* app */ app:{
    signingConfigs:[{name:'local'}], products:[{name:'main', signingConfig: null, note:'products: [{}]'}, {name:'other'}]}}`;
  const changed=addProductSigningReference(source,'local');
  assert.equal(changed,source.replace('signingConfig: null','signingConfig: "local"'));
  assert.equal(JSON5.parse(changed).app.products[1].signingConfig,undefined);
  assert.throws(()=>addProductSigningReference(source,'wrong'),/已变化/);
  const duplicate=`{app:{products:[{name:'shadow'}]},app:{signingConfigs:[{name:'local'}],products:[{name:'main'}]}}`;
  assert.throws(()=>addProductSigningReference(duplicate,'local'),/无法安全/);
});

test('先在 DevEco 签名或再次准备签名时，环境基线始终使用受检查点保护的实施原文',async t=>{
  const f=await fixture(t);
  const baseline=path.join(f.root,'baseline.json'),snapshot=path.join(f.root,'implemented-profile.json');
  await writeFile(baseline,JSON.stringify(await captureFileBaseline(f.project,['build-profile.json5','entry/source.ets'])));
  await writeFile(snapshot,JSON.stringify({project:f.project,content:f.profile,
    sha256:createHash('sha256').update(f.profile).digest('hex')}));
  const outputs=await checkpointOutputs([baseline,snapshot],[f.root]);
  await f.store.update(s=>{
    s.tasks[0].context.implement.baselines={A:baseline};
    s.tasks[0].context.implement.signingBaselinePath=snapshot;
    s.tasks[0].stages=[{id:'implement',name:'代码实施',status:'completed',outputs}];
  });
  const source=await configure(f);
  const service=createVerificationPreparation({...f,environmentInspector:async()=>({ok:true})});
  for(let i=0;i<2;i++){
    await service.createSigningWorkspace('HE-test');
    await service.save('HE-test',{kind:'build-only',confirmSigning:true});
    const env=JSON.parse(await readFile(baseline)).environmentChanges[0];
    assert.equal(env.beforeContent,f.profile,'签名前比较文本必须与实施时逐字一致，不能重排或夹入签名行');
    assert.equal(env.sha256,createHash('sha256').update(await readFile(source)).digest('hex'));
    await checkCheckpoint(f.store.read().tasks[0].stages[0]);
  }
  await writeFile(snapshot,JSON.stringify({project:f.project,content:'tampered',sha256:'bad'}));
  await assert.rejects(service.save('HE-test',{kind:'build-only',confirmSigning:true}),/配置快照已变化/);
});

test('旧任务没有实施快照时，拒绝将带签名材料的准备快照误登记为实施原文',async t=>{
  const f=await fixture(t),baseline=path.join(f.root,'baseline.json');
  await writeFile(baseline,JSON.stringify(await captureFileBaseline(f.project,['build-profile.json5'])));
  await f.store.update(s=>{s.tasks[0].context.implement.baselines={A:baseline};});
  await configure(f);
  const service=createVerificationPreparation({...f,environmentInspector:async()=>({ok:true})});
  await service.createSigningWorkspace('HE-test');
  await assert.rejects(service.save('HE-test',{kind:'build-only',confirmSigning:true}),/不能把已签名配置登记/);
  assert.equal(JSON.parse(await readFile(baseline)).environmentChanges,undefined);
});


test('工程占用按真实路径检查，其他任务运行时拒绝签名快照及保存', async t => {
  const f = await fixture(t), alias = path.join(f.root, 'alias');
  await symlink(f.project, alias);
  await f.store.update(s => s.tasks.push({id:'HE-running', name:'构建任务', mode:'development',
    target:'existing', project:alias, status:'running'}));
  const service = createVerificationPreparation({...f, environmentInspector:async () => {throw new Error('不应进入环境检查');}});
  for (const operation of [() => service.createSigningWorkspace('HE-test'), () => service.save('HE-test', {kind:'build-only'})])
    await assert.rejects(operation(), error => error.status === 409 && /构建任务/.test(error.message));
  await assert.rejects(readFile(path.join(f.dataRoot,'verification/HE-test/signing-before.json')), /ENOENT/);
  assert.equal(f.store.read().tasks[0].preparationBusy, undefined);
  assert.equal(await readFile(path.join(f.project,'build-profile.json5'),'utf8'), f.profile);
});

test('两个任务同时准备同一工程时只成功一个，签名准备失败保留占用并可放弃', async t => {
  const f = await fixture(t);
  await f.store.update(s => s.tasks.push({...structuredClone(s.tasks[0]), id:'HE-other'}));
  const service = createVerificationPreparation({...f, environmentInspector:async () => ({ok:false,error:'环境不可用'})});
  const results = await Promise.allSettled(['HE-test','HE-other'].map(id => service.createSigningWorkspace(id)));
  assert.equal(results.filter(item => item.status === 'fulfilled').length, 1);
  const owner = f.store.read().tasks.find(task => task.signingPreparation), other = f.store.read().tasks.find(task => !task.signingPreparation);
  assert.equal(results.find(item => item.status === 'rejected').reason.status, 409);
  await assert.rejects(service.save(owner.id, {kind:'build-only'}), /环境不可用/);
  assert.ok(service.read(owner.id).signingPreparation);
  assert.equal(f.store.read().tasks.find(task => task.id === owner.id).projectAccess, undefined);
  await assert.rejects(service.createSigningWorkspace(other.id), /准备签名/);
  await service.abandonSigning(owner.id);
  assert.equal(service.read(owner.id).signingPreparation, null);
  await assert.rejects(readFile(path.join(f.dataRoot,'verification',owner.id,'signing-before.json')), /ENOENT/);
  await service.createSigningWorkspace(other.id);
});

test('重复准备不覆盖签名前快照，成功保存释放工程，放弃不回滚用户改动', async t => {
  const f = await fixture(t);
  const service = createVerificationPreparation({...f, environmentInspector:async () => ({ok:true})});
  await service.createSigningWorkspace('HE-test');
  const before = path.join(f.dataRoot,'verification/HE-test/signing-before.json');
  const original = await readFile(before,'utf8');
  const profile = await configure(f);
  const signed = await readFile(profile,'utf8');
  await service.createSigningWorkspace('HE-test');
  assert.equal(await readFile(before,'utf8'), original);
  await service.save('HE-test', {kind:'build-only',confirmSigning:true});
  assert.equal(service.read('HE-test').signingPreparation, null);
  await assert.rejects(readFile(before),{code:'ENOENT'});
  await service.createSigningWorkspace('HE-test');
  const sanitized=JSON.parse(await readFile(before,'utf8'));
  assert.deepEqual(sanitized.profile.app.signingConfigs[0].material,{});
  assert.deepEqual(JSON.parse(sanitized.profileContent).app.signingConfigs[0].material,{});
  await service.abandonSigning('HE-test');
  assert.equal(await readFile(profile,'utf8'), signed);
});
