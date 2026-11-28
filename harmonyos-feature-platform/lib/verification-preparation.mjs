import {taskDemos, demoTask} from './demo-projects.mjs';
import JSON5 from 'json5';
import {acquireProjectAccess, taskProject} from './project-access.mjs';
import {signingSnapshot, checkSigningChanges, updateSigningBaselines, implementationSigningProfile} from './signing-baseline.mjs';
import {isDeepStrictEqual} from 'node:util';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { devecoEnvironment } from './deveco-environment.mjs';
import { inspectVerificationEnvironment } from '../engine/scripts/inspect-verification-environment.mjs';
import { listConnectedDevices } from '../engine/scripts/list-connected-devices.mjs';
import { listInstalledEmulators } from '../engine/scripts/list-installed-emulators.mjs';
import { inspectSigning, signingIdentity, assertProjectSigning } from '../engine/scripts/lib/signing-build.mjs';
import {selectProductSigning, addProductSigningReference} from './product-signing.mjs';
const execute = promisify(execFile);
const busy = task => ['running', 'queued', 'pausing', 'cancelling'].includes(task.status);
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
export const signingManifestPath = (dataRoot, id, demoId) => {
  if (demoId && !/^D[0-9]{2,}$/.test(demoId)) throw new Error('Demo 编号无效');
  return path.join(dataRoot, 'verification', id, demoId ? 'signing-' + demoId + '.json' : 'signing.json');
};
const beforePath = (dataRoot,id,demoId) => path.join(dataRoot,'verification',id,demoId ? 'signing-before-' + demoId + '.json' : 'signing-before.json');

export function createVerificationPreparation({ store, dataRoot, commandRunner = execute, environmentInspector = inspectVerificationEnvironment, onReleased = async () => {} }) {
  const find = id => {
    const task = store.read(s => s.tasks.find(task => task.id === id));
    if (!task) fail('任务不存在', 404);
    if (task.mode !== 'development') fail('仅特性开发验证支持验证设置');
    return task;
  };
  // Opening and saving verification settings explicitly selects the current global environment.
  const envFor = () => devecoEnvironment(store.read().settings);
  const list = async (kind, env) => {
    if (kind === 'real-device') return listConnectedDevices({env, commandRunner});
    if (kind !== 'emulator') fail('设备类型无效');
    return listInstalledEmulators({commandRunner: args => commandRunner('devecocli', args, {env, timeout: 10000, maxBuffer: 4 * 1024 * 1024})});
  };
  const releaseOperation = async id => {
    await store.update(s => {
      const task = s.tasks.find(task => task.id === id);
      if (task) { task.preparationBusy = false; delete task.projectAccess; }
    });
    await onReleased();
  };
  return {
    read(id) { const task = find(id); return {...task.verificationPreparation, demos:taskDemos(task).map(({demoId,project,scenarioIds,reason}) => ({demoId,project,scenarioIds,reason})), signingPreparation:task.signingPreparation || null}; },
    async abandonSigning(id) {
      find(id);
      await store.update(async s => {
        const task = s.tasks.find(task => task.id === id);
        if (busy(task) || task.preparationBusy) fail('请等待当前操作结束后再放弃签名准备', 409);
        for (const demo of taskDemos(task)) await unlink(beforePath(dataRoot,id,task.context?.implement?.demos ? demo.demoId : undefined)).catch(error => {if (error.code !== 'ENOENT') throw error;});
        delete task.signingPreparation;
      });
      await onReleased();
      return {released:true};
    },
    async createSigningWorkspace(id) {
      const task = find(id);
      if (busy(task) || task.preparationBusy) fail('请暂停任务并等待当前阶段结束后准备原工程签名', 409);
      const project = taskProject(task);
      if (!project) fail('Demo 尚未实施完成，请在代码实施完成后配置原工程签名');
      await store.update(async s => {
        const current = s.tasks.find(task => task.id === id);
        if (busy(current) || current.preparationBusy) fail('任务状态已变化，请稍后重试', 409);
        await acquireProjectAccess(s, current, 'settings');
        current.preparationBusy = true;
      });
      try {
        // Reopening the dialog must keep the original pre-signing snapshot.
        if (task.signingPreparation) return {...task.signingPreparation, profile:path.join(task.signingPreparation.project, 'build-profile.json5')};
        const parent = path.join(dataRoot, 'verification', id);
        await mkdir(parent, {recursive:true, mode:0o700});
        const demos = taskDemos(task);
        // Collect every snapshot before publishing the signing session.
        const snapshots = await Promise.all(demos.map(demo => signingSnapshot(demo.project)));
        for (const [index,demo] of demos.entries()) await writeFile(beforePath(dataRoot,id,task.context?.implement?.demos ? demo.demoId : undefined),JSON.stringify(snapshots[index]),{mode:0o600});
        await store.update(s => {
          const current = s.tasks.find(task => task.id === id);
          current.signingPreparation = {project:current.projectAccess.project, projects:current.projectAccess.projects, startedAt:new Date().toISOString()};
        });
        return {project,projects:demos.map(demo => demo.project),profile:path.join(project,'build-profile.json5')};
      } finally {
        await releaseOperation(id);
      }
    },
    async inspect(id, kind) {
      const task = find(id);
      let env = envFor(task);
      const environment = await environmentInspector({sdk: env.DEVECO_SDK_HOME, env});
      if (environment.binding) env = devecoEnvironment({buildEnvironment:environment.binding}, env);
      if (!kind || kind === 'build-only') return {environment, candidates: []};
      try { return {environment, ...await list(kind, env)}; }
      catch (error) { return {environment, status: 'error', error: error.killed ? '设备查询超时' : error.message, candidates: []}; }
    },
    async save(id, input) {
      const task = find(id);
      if (busy(task) || task.preparationBusy) fail('请暂停任务并等待当前阶段结束后配置验证设置', 409);
      if (!['build-only', 'real-device', 'emulator'].includes(input.kind)) fail('请选择验证环境');
      await store.update(async s => {
        const current = s.tasks.find(task => task.id === id);
        if (busy(current) || current.preparationBusy) fail('任务状态已变化，请稍后重试', 409);
        await acquireProjectAccess(s, current, 'settings');
        current.preparationBusy = true;
      });
      try {
        let env = envFor(task);
        const environment = await environmentInspector({sdk: env.DEVECO_SDK_HOME, env});
        if (!environment.ok) fail(environment.error);
        if (environment.binding) env = devecoEnvironment({buildEnvironment:environment.binding}, env);
        let device = null;
        if (input.kind !== 'build-only') {
          let devices = await list(input.kind, env);
          device = devices.candidates.find(item => item.selectionId === input.selectionId);
          if (!device) fail('所选设备已不在候选列表中，请重新查询');
          if (input.kind === 'emulator') {
            if (!device.running) await commandRunner('devecocli', ['emulator', 'start', device.name], {env, timeout: 60000, maxBuffer: 1024 * 1024});
            for (let attempt = 0; attempt < 10; attempt++) {
              devices = await list('emulator', env);
              device = devices.candidates.find(item => item.selectionId === input.selectionId);
              if (!device) fail('所选模拟器已不存在');
              if (device.running && device.serial) {
                const connected = await list('real-device', env);
                if (connected.candidates.some(item => item.serial === device.serial)) break;
              }
              if (attempt === 9) fail('模拟器未就绪或序列号未连接，请稍后重新确认');
              await new Promise(done => setTimeout(done, 1000));
            }
          }
        }
        const demos = taskDemos(task);
        if (!demos.length && (input.kind === 'real-device' || input.confirmSigning)) fail('Demo 尚未实施完成，请在代码实施完成后配置原工程签名');
        // Before implementation, build-only settings can still be saved.
        const signingByDemo = {};
        for (const demo of demos) {
          const scoped = demoTask(task,demo);
          const project = demo.project;
          const demoId = task.context?.implement?.demos ? demo.demoId : undefined;
          const savedSigning = demoId ? task.verificationPreparation?.signingByDemo?.[demoId] : task.verificationPreparation?.signing;
          const source = project ? path.join(project, 'build-profile.json5') : null;
          let profile, profileContent;
          if (source) {
            profileContent = await readFile(source, 'utf8');
            profile = JSON5.parse(profileContent);
          }
          // Match the build engine's default product selection: the first declared product.
          const product = profile?.app?.products?.[0];
          const selection = profile ? selectProductSigning(profile) : {name:null,needsReference:false};
          const name = selection.name;
          if ((input.signingSource && path.resolve(input.signingSource) !== path.resolve(source || '.')) ||
              (input.signingName && input.signingName !== name)) fail('签名由原工程自动识别，不接受外部配置或其他签名名称');
          let signing = {status: input.kind === 'real-device' ? 'required' : 'check_on_install'};
          let checkpointUpdates = [];
          if (!selection.needsReference && !input.confirmSigning && savedSigning?.status === 'configured') {
            const inspected = await signingIdentity(signingManifestPath(dataRoot, id, demoId));
            await assertProjectSigning(project, {product:product?.name}, inspected);
            signing = {status:'configured', fingerprint:inspected.fingerprint, certificateFingerprint:inspected.certificateFingerprint};
          } else if (name) {
            const beforeFile = beforePath(dataRoot,id,demoId);
            let before;
            try { before = JSON.parse(await readFile(beforeFile, 'utf8')); }
            catch (error) { if (error.code !== 'ENOENT') throw error; }
            if (!before) {
              if (task.signingPreparation || selection.needsReference) fail('请先点击“准备原工程签名”，再配置并确认签名');
              const implemented = await implementationSigningProfile(scoped);
              if (implemented && !isDeepStrictEqual(JSON5.parse(implemented), profile))
                fail('实施完成后签名配置已变化，请先准备原工程签名，再确认签名差异');
            }
            if (before) await checkSigningChanges(before, project);
            let inspected = await inspectSigning(source, name);
            if (selection.needsReference) {
              // All material files and user changes must pass before touching the
              // project. Keep the edit limited to the first product's reference.
              await updateSigningBaselines(scoped,project,before.profileContent,{validateOnly:true});
              if (await readFile(source, 'utf8') !== profileContent) fail('工程配置在检查期间发生变化，请重新保存验证设置', 409);
              await writeFile(source, addProductSigningReference(profileContent,name));
              await checkSigningChanges(before, project);
              inspected = await inspectSigning(source,name);
            }
            if (before) checkpointUpdates = await updateSigningBaselines(scoped, project, before.profileContent);
            else if (await readFile(source, 'utf8') !== profileContent) fail('工程配置在检查期间发生变化，请重新保存验证设置', 409);
            const file = signingManifestPath(dataRoot, id, demoId);
            await mkdir(path.dirname(file), {recursive: true, mode: 0o700});
            await writeFile(file, JSON.stringify({source, name, product:product.name, fingerprint: inspected.fingerprint, direct:true}), {mode: 0o600});
            signing = {status: 'configured', fingerprint: inspected.fingerprint, certificateFingerprint: inspected.certificateFingerprint,
              ...(selection.needsReference ? {productReferenceAdded:true} : {})};
          } else if (input.kind === 'real-device' || input.confirmSigning) fail('原工程构建目标尚未配置签名，请先准备原工程签名，在 DevEco Studio 配置完成后保存；签名会自动识别');
          await store.update(s => {
            const current = s.tasks.find(task => task.id === id);
            const stage = current.stages?.find(stage => stage.id === 'implement');
            for (const update of checkpointUpdates) {
              const output = stage?.outputs?.find(item => item.path === update.path);
              if (output) {
                if (output.sha256 !== update.beforeSha256) fail('实施检查点已变化，请重新校验后确认签名', 409);
                output.sha256 = update.sha256;
              }
            }
            if (demoId) current.verificationPreparation = {...current.verificationPreparation, signingByDemo:{...current.verificationPreparation?.signingByDemo,[demoId]:signing}};
          });
          signingByDemo[demo.demoId] = signing;
        }
        const signing = demos.length ? signingByDemo[demos[0].demoId] : {status:input.kind === 'real-device' ? 'required' : 'check_on_install'};
        const preparation = {kind: input.kind, device, signing, ...(task.context?.implement?.demos ? {signingByDemo} : {}), environment, confirmedAt: new Date().toISOString()};
        await store.update(s => {
          const current = s.tasks.find(task => task.id === id);
          current.verificationPreparationHistory = [...(current.verificationPreparationHistory || []), preparation];
          current.verificationPreparation = preparation;
          delete current.signingPreparation;
          current.verificationCheck = null;
          if (current.executionConfig) {
            current.executionConfig.sdk = env.DEVECO_SDK_HOME || '';
            current.executionConfig.studio = environment.binding?.studio || env.DEVECO_CLI_STUDIO_PATH || '';
            if (environment.binding) {
              current.executionConfig.buildEnvironment = environment.binding;
              current.executionConfig.sdk = environment.binding.sdk;
            } else delete current.executionConfig.buildEnvironment;
          }
        });
        for (const demo of demos) await unlink(beforePath(dataRoot,id,task.context?.implement?.demos ? demo.demoId : undefined)).catch(error => {if (error.code !== 'ENOENT') throw error;});
        return preparation;
      } finally {
        await releaseOperation(id);
      }
    },
  };
}
