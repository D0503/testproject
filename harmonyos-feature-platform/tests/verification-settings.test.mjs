import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkVerificationSettings} from '../lib/verification-settings.mjs';
const environment = {ok:true, checkedAt:'old', effective:{sdk:'/sdk',studio:'/studio',javaHome:'/java',node:'/node'}, tools:{hvigor:'/hvigor'}};
const task = kind => ({id:'HE-test', mode:'development', verificationPreparation:{kind, environment, device:kind === 'build-only' ? null : {serial:'chosen'}, signing:{status:'check_on_install'}}});
const dependencies = () => ({environmentInspector:async()=>({...environment,checkedAt:'new'}), deviceLister:async()=>({candidates:[{serial:'chosen'}]})});

test('验证设置首次需明确选择；已确认仅构建自动复用且不查询设备',async()=>{
  let inspected=0;
  const deps=dependencies();deps.environmentInspector=async()=>{inspected++;return environment;};
  assert.equal((await checkVerificationSettings({id:'new'},{},'/data',deps)).code,'missing');
  assert.equal(inspected,0);
  deps.deviceLister=async()=>assert.fail('仅构建不枚举或启动设备');
  const current=task('build-only');
  const before=JSON.stringify(current);
  const checked=await checkVerificationSettings(current,{},'/data',deps);
  assert.equal(checked.ok,true);assert.equal(checked.code,'reused');
  assert.equal(JSON.stringify(current),before);
});

test('设备验证只复用明确选择；离线不代选，恢复连接无需重新保存',async()=>{
  const current=task('emulator'),deps=dependencies();
  let candidates=[{serial:'another-device'}];
  deps.deviceLister=async()=>({candidates});
  assert.equal((await checkVerificationSettings(current,{},'/data',deps)).code,'device_unavailable');
  candidates.push({serial:'chosen'});
  assert.equal((await checkVerificationSettings(current,{},'/data',deps)).ok,true);
  assert.equal(current.verificationPreparation.device.serial,'chosen');
  current.verificationPreparation.device=null;
  assert.equal((await checkVerificationSettings(current,{},'/data',deps)).code,'missing_device');
});

test('构建环境变化或检查失败才要求处理；自动检查沿用本轮绑定配置',async()=>{
  const current=task('build-only');current.executionConfig={sdk:'/old',studio:'/old-studio'};
  const deps=dependencies();
  deps.environmentInspector=async({sdk,env})=>{
    assert.equal(sdk,'/old');assert.equal(env.DEVECO_CLI_STUDIO_PATH,'/old-studio');
    return {...environment,effective:{...environment.effective,sdk}};
  };
  assert.equal((await checkVerificationSettings(current,{sdk:'/new',studio:'/new-studio'},'/data',deps)).code,'environment_changed');
  deps.environmentInspector=async()=>({ok:false,error:'JDK 无法启动'});
  const checked=await checkVerificationSettings(current,{},'/data',deps);
  assert.equal(checked.code,'environment_error');assert.match(checked.reason,/JDK/);
});

test('真机缺签名、材料指纹变化或设备服务异常阻止自动继续',async()=>{
  const current=task('real-device'),deps=dependencies();
  assert.equal((await checkVerificationSettings(current,{},'/data',deps)).code,'missing_signing');
  current.verificationPreparation.signing={status:'configured',fingerprint:'approved'};
  deps.inspectIdentity=async()=>{throw new Error('签名材料已变化');};
  assert.match((await checkVerificationSettings(current,{},'/data',deps)).reason,/签名材料已变化/);
  deps.deviceLister=async()=>{throw new Error('HDC 服务异常');};
  const checked=await checkVerificationSettings(current,{},'/data',deps);
  assert.equal(checked.ok,false);assert.match(checked.reason,/HDC/);
});


test('旧任务没有工具链绑定时仍优先使用原 SDK 和 Studio，不因全局设置变化而阻塞', async () => {
  const current = task('build-only');
  current.executionConfig={sdk:'/sdk',studio:'/studio'};
  const deps = dependencies();
  deps.environmentInspector=async ({sdk,env}) => {
    assert.equal(sdk,'/sdk');
    assert.equal(env.DEVECO_CLI_STUDIO_PATH,'/studio');
    return environment;
  };
  const checked = await checkVerificationSettings(current,{sdk:'/another-sdk',studio:'/another-studio'},'/data',deps);
  assert.equal(checked.ok,true);
});
