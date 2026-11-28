import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp, mkdir, writeFile, readFile, rm, symlink} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {inspectVerificationEnvironment} from '../engine/scripts/inspect-verification-environment.mjs';
import {resolveBuildTools, runHvigorBuild} from '../engine/scripts/lib/hvigor-build.mjs';
import {buildFingerprint} from '../engine/scripts/variant-build-decision.mjs';
import {resolveHdc} from '../engine/scripts/list-connected-devices.mjs';
import {devecoEnvironment, executionSettings} from '../lib/deveco-environment.mjs';
import {checkVerificationSettings} from '../lib/verification-settings.mjs';
import {createVerificationPreparation} from '../lib/verification-preparation.mjs';
import {compileImplementation} from '../lib/implementation-build.mjs';
import {checkRuntime} from '../lib/preflight.mjs';
import {createStore} from '../lib/store.mjs';
const execute = promisify(execFile);

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'build-environment-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const environments = [];
  for (const name of ['A', 'B']) {
    const studio = path.join(root, name + '.app');
    const base = process.platform === 'darwin' ? path.join(studio, 'Contents') : studio;
    const sdk = path.join(base, 'sdk');
    const javaHome = process.platform === 'darwin' ? path.join(base, 'jbr/Contents/Home') : path.join(base, 'jbr');
    await mkdir(sdk, {recursive:true});
    const node = path.join(base, 'tools/node', process.platform === 'win32' ? 'node.exe' : 'bin/node');
    await mkdir(path.dirname(node), {recursive:true});
    await symlink(process.execPath, node);
    await mkdir(path.join(javaHome,'bin'), {recursive:true});
    await writeFile(path.join(javaHome,'bin/java'), '#!/bin/sh\nexit 0\n', {mode:0o755});
    for (const file of ['ohpm/bin/pm-cli.js', 'hvigor/bin/hvigorw.js']) {
      const script = path.join(base,'tools',file);
      await mkdir(path.dirname(script), {recursive:true});
      await writeFile(script, 'console.log(JSON.stringify({sdk:process.env.DEVECO_SDK_HOME,studio:process.env.DEVECO_CLI_STUDIO_PATH,javaHome:process.env.JAVA_HOME}));');
    }
    const settings = {sdk,studio};
    const inspection = await inspectVerificationEnvironment({sdk,env:devecoEnvironment(settings)});
    assert.equal(inspection.ok,true,inspection.error);
    environments.push({settings,inspection});
  }
  const project = path.join(root,'project');
  await mkdir(project);
  await writeFile(path.join(project,'build-profile.json5'), '{app:{products:[{name:"default"}],signingConfigs:[]}}');
  return {root,project,a:environments[0],b:environments[1]};
}

test('检查、设备查询和三步构建共用已解析工具链，全局环境变化不能替换本轮配置', {skip:process.platform === 'win32'}, async t => {
  const {root,project,a,b} = await fixture(t);
  const task = {id:'HE-env',executionConfig:{...a.settings,buildEnvironment:a.inspection.binding},
    verificationPreparation:{kind:'emulator',environment:a.inspection,device:{serial:'chosen'}}};
  const env = devecoEnvironment(executionSettings(task,b.settings), {...process.env,SECRET_TOKEN:'private'});
  assert.equal(env.DEVECO_SDK_HOME,a.settings.sdk);
  assert.equal(env.DEVECO_CLI_STUDIO_PATH,a.settings.studio);
  assert.doesNotMatch(JSON.stringify(a.inspection.binding), /SECRET_TOKEN|private/);
  const checked = await checkVerificationSettings(task,b.settings,root,{
    deviceLister:async ({env:deviceEnv}) => {
      assert.equal(deviceEnv.HARMONY_BUILD_ENVIRONMENT,env.HARMONY_BUILD_ENVIRONMENT);
      assert.equal(deviceEnv.JAVA_HOME,a.inspection.binding.javaHome);
      return {candidates:[{serial:'chosen'}]};
    },
  });
  assert.equal(checked.ok,true,checked.reason);
  const tools = await resolveBuildTools(path.join(a.settings.sdk,'default'),env);
  let count = 0;
  const built = await runHvigorBuild(project,{product:'default',buildMode:'debug'}, {tools,runner:async (stage,cwd,buildEnv) => {
    count++;
    assert.equal(stage.command,a.inspection.binding.tools.node);
    assert.equal(cwd,project);
    assert.equal(buildEnv.DEVECO_SDK_HOME,a.settings.sdk);
    assert.equal(buildEnv.HARMONY_BUILD_ENVIRONMENT,env.HARMONY_BUILD_ENVIRONMENT);
    return {exitCode:0,stdout:'ok'};
  }});
  assert.equal(built.exitCode,0);
  assert.equal(count,3);
});

test('验证设置显式切换后同时更新确认和任务绑定，环境检查失败保留原配置', {skip:process.platform === 'win32'}, async t => {
  const {root,project,a,b} = await fixture(t);
  const dataRoot = path.join(root,'data'), store = await createStore(dataRoot);
  await store.update(s => {
    Object.assign(s.settings,b.settings);
    s.tasks.push({id:'HE-env',mode:'development',status:'paused',target:'existing',project,
      executionConfig:{...a.settings,model:'fixture/model',buildEnvironment:a.inspection.binding},
      verificationPreparation:{kind:'build-only',environment:a.inspection}});
  });
  const preparation = createVerificationPreparation({store,dataRoot});
  const preview = await preparation.inspect('HE-env','build-only');
  assert.equal(preview.environment.binding.sdk,b.settings.sdk);
  assert.equal(store.read().tasks[0].executionConfig.buildEnvironment.sdk,a.settings.sdk);
  await preparation.save('HE-env',{kind:'build-only'});
  const updated = store.read().tasks[0];
  assert.deepEqual(updated.executionConfig.buildEnvironment,updated.verificationPreparation.environment.binding);
  assert.equal(updated.executionConfig.buildEnvironment.sdk,b.settings.sdk);
  assert.equal(updated.executionConfig.model,'fixture/model');
  assert.equal((await checkVerificationSettings(updated,a.settings,dataRoot)).ok,true);
  await store.update(s => {s.settings.studio=path.join(root,'missing.app');});
  await assert.rejects(preparation.save('HE-env',{kind:'build-only'}), /未找到/);
  assert.deepEqual(store.read().tasks[0].executionConfig,updated.executionConfig);
  assert.deepEqual(store.read().tasks[0].verificationPreparation,updated.verificationPreparation);
});

test('运行前检查返回白名单工具链绑定，实施构建使用同一绑定而不重新选择全局环境', {skip:process.platform === 'win32'}, async t => {
  const {root,project,a,b} = await fixture(t);
  const engineRoot = fileURLToPath(new URL('../engine',import.meta.url));
  const preflight = await checkRuntime({task:{mode:'development'},settings:{...a.settings,backend:'OpenCode',model:'fixture/model'},
    engineRoot,dataRoot:root,resolveExecutable:async () => process.execPath});
  assert.equal(preflight.ok,true,JSON.stringify(preflight.checks));
  assert.deepEqual(preflight.resolved.buildEnvironment,a.inspection.binding);
  assert.equal(preflight.checks.find(item=>item.name==='ohpm').message,a.inspection.binding.tools.ohpm);
  assert.equal(preflight.checks.find(item=>item.name==='hvigorw').message,a.inspection.binding.tools.hvigor);
  assert.equal(preflight.checks.some(item=>/PATH 中未找到/.test(item.message)),false);
  const result = await compileImplementation({project,workspace:root,settings:{...b.settings,buildEnvironment:preflight.resolved.buildEnvironment}});
  const log = await readFile(result.log,'utf8');
  assert.ok(log.includes(a.settings.sdk));
  assert.ok(log.includes(a.inspection.binding.javaHome));
  assert.equal(log.includes(b.settings.sdk),false);
});

test('绑定工具链缺失或 SDK 不一致时明确阻塞，不回退到其他环境或 PATH 的 HDC', {skip:process.platform === 'win32'}, async t => {
  const {root,a,b} = await fixture(t);
  const env = devecoEnvironment({buildEnvironment:a.inspection.binding});
  await assert.rejects(resolveBuildTools(b.settings.sdk,env),/SDK 与本轮/);
  await rm(a.inspection.binding.tools.hvigor);
  await assert.rejects(resolveBuildTools(a.settings.sdk,env),/本轮绑定的 hvigor/);
  const bin = path.join(root,'bin');
  await mkdir(bin);
  await writeFile(path.join(bin,process.platform === 'win32' ? 'hdc.exe' : 'hdc'),'fixture');
  await assert.rejects(resolveHdc({...env,PATH:bin}),/hdc/i);
});

test('工具链绑定变化使构建缓存指纹失效', {skip:process.platform === 'win32'}, async t => {
  const {project,a,b} = await fixture(t);
  const before = process.env.HARMONY_BUILD_ENVIRONMENT;
  t.after(() => {if (before === undefined) delete process.env.HARMONY_BUILD_ENVIRONMENT; else process.env.HARMONY_BUILD_ENVIRONMENT=before;});
  process.env.HARMONY_BUILD_ENVIRONMENT=JSON.stringify(a.inspection.binding);
  const first = await buildFingerprint(project,'same-inputs');
  process.env.HARMONY_BUILD_ENVIRONMENT=JSON.stringify(b.inspection.binding);
  assert.notEqual(await buildFingerprint(project,'same-inputs'),first);
});
