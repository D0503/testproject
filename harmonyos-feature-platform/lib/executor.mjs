import {runReviewWorkerWithRecovery} from './review-worker-recovery.mjs';
import {inspectImageFailure,temporaryImageFailure} from './image-recovery.mjs';
import {taskDemos} from './demo-projects.mjs';
import {acquireProjectAccess} from './project-access.mjs';
import {checkVerificationSettings} from './verification-settings.mjs';
import { isContinuousReview } from './review-agent.mjs';
import { installEngineSkill, removeEngineSkill, engineSkillRoot } from './engine-skill.mjs';
import { probeModel } from './model-probe.mjs';
import { mkdir, readFile, writeFile, realpath, stat, unlink, rm, readdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import { loadCapabilities } from './capabilities.mjs';
import { createDeliveryDirectory } from './output-paths.mjs';
import { getBackend } from './backends/index.mjs';
import { hasEmptyAssistantMessage } from './backends/opencode.mjs';
import { signingManifestPath } from './verification-preparation.mjs';
import { signingIdentity } from '../engine/scripts/lib/signing-build.mjs';
import { devecoEnvironment, executionSettings } from './deveco-environment.mjs';
import { createProcessRunner } from './process-runner.mjs';
import { bindResources, resourceHash, pruneAgentSnapshots } from './agent-resources.mjs';
import { taskModelSettings } from './model-config.mjs';
import {
  createStages,
  stagePrompt,
  assertStageResult,
  validateStage,
  checkCheckpoint,
  revalidateImplementationCheckpoint,
  checkpointOutputs,
} from './workflow.mjs';
import { createTaskLogs } from './task-logs.mjs';
import { validateOutputs } from './report-validation.mjs';
import {
  bindEngine,
  verifyEngineSnapshot,
} from './capability-versions.mjs';
import { checkRuntime } from './preflight.mjs';
import { classified, executionError } from './errors.mjs';
import { createDeliveryPackage } from './delivery.mjs';
const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
};
function fail(message, status = 409) {
  throw Object.assign(new Error(message), { status });
}
const sharedSessionKey = (task, stageId) => isContinuousReview(task, stageId) ? 'reviewSessionId'
  : task.mode === 'development' && ['resolve','criteria','implement','verify'].includes(stageId) ? 'developmentSessionId' : null;

export async function createExecutor({
  store,
  engineRoot,
  dataRoot,
  resolveExecutable = getBackend('OpenCode').resolveExecutable,
  spawnProcess,
  validateResult = validateOutputs,
  stageValidator = validateStage,
  preflightChecker = checkRuntime,
  packageDelivery = createDeliveryPackage,
  platformVersion = '0.9.1',
  idleTimeoutMs = Number(process.env.OPENCODE_IDLE_TIMEOUT_MS) || 30 * 60 * 1000,
  timeoutMs = Number(process.env.OPENCODE_TASK_TIMEOUT_MS) || 0,
}) {
  const logs = await createTaskLogs(dataRoot),
    active = new Map(), starts = new Map();
  const externalQueue = [], externalActive = new Set();
  let reviewExtraActive = 0;
  let preferExternal = true;
  let queue = Promise.resolve(),
    stopping = false;
  const serial = (fn) => {
    const result = queue.then(fn);
    queue = result.catch(() => {});
    return result;
  };
  const taskOf = (id) => store.read(s => s.tasks.find(t => t.id === id));
  const canResume = (task) => task && (['waiting', 'paused', 'failed', 'interrupted'].includes(task.status)) && Boolean(task.workspace);
  const mutate = (id, fn) =>
    store.update((s) => {
      const task = s.tasks.find((t) => t.id === id);
      if (task) fn(task);
    });
  await store.update(async (s) => {
    for (const t of s.tasks) {
      t.preparationBusy = false;
      delete t.projectAccess;
      delete t.engineSnapshot;
      if (Array.isArray(t.logs)) {
        await logs.migrate(t.id, t.logs);
        delete t.logs;
      }
      if (!t.stages) t.stages = createStages(t.mode);
      if (['running', 'queued', 'cancelling', 'pausing'].includes(t.status)) {
        t.status = 'interrupted';
        t.updatedAt = new Date().toISOString();
        for (const stage of t.stages) if (stage.status === 'running') stage.status = 'interrupted';
        await logs.append(t.id, '平台重启，上次执行已中断；不会自动继续修改工程。');
      }
    }
  });
  // Reclaim signing data left by tasks deleted by older platform versions.
  const verificationRoot = path.join(dataRoot, 'verification');
  const verificationEntries = await readdir(verificationRoot).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const retainedTasks = new Set(store.read(s => s.tasks.map(t => t.id)));
  for (const id of verificationEntries)
    if (/^HE-[a-zA-Z0-9-]+$/.test(id) && !retainedTasks.has(id))
      await rm(path.join(verificationRoot, id), {recursive:true, force:true});
  // 删除旧中央缓存；执行内容只保留在任务 Skill 副本中。
  await rm(path.join(dataRoot, 'engines'), {recursive:true, force:true});
  async function collectTaskSkills() {
    const discardedWorkspaces = new Set();
    for (const task of store.read().tasks) {
      const retained = active.has(task.id) ||
        ['running', 'queued', 'cancelling', 'pausing'].includes(task.status) ||
        canResume(task);
      for (const workspace of [task.workspace, ...(task.executions || []).map(item => item.workspace)])
        if (workspace && (!retained || workspace !== task.workspace)) discardedWorkspaces.add(workspace);
    }
    for (const workspace of discardedWorkspaces) await removeEngineSkill(workspace);
  }
  await collectTaskSkills();
  async function verifyBoundSnapshots(task) {
    try {
      if (task.verificationRuntime) throw new Error('该任务使用已移除的验证引擎升级模式，请使用当前版本重新执行；已有工程和交付文件保留');
      if (!task.capabilityBinding?.engineHash) throw new Error('能力版本绑定缺失，请使用当前版本重新执行');
      if (!task.workspace) throw new Error('任务工作目录缺失，请使用当前版本重新执行');
      const root = engineSkillRoot(task.workspace);
      await verifyEngineSnapshot(root, task.capabilityBinding.engineHash);
      if (!task.agentBinding?.root || !task.agentBinding.hash ||
          (await resourceHash(task.agentBinding.root)).hash !== task.agentBinding.hash)
        throw new Error('Agent 快照缺失或已变化，请使用当前版本重新执行');
      return root;
    } catch (error) {
      const message = error.code === 'ENOENT' ? '任务绑定的能力或 Agent 快照缺失，请使用当前版本重新执行' : error.message;
      throw Object.assign(executionError(message, 'version'), {status:409});
    }
  }
  const setStage = (id, stageId, fn) =>
    mutate(id, (t) => {
      const stage = t.stages.find((s) => s.id === stageId);
      fn(stage);
      t.stage = t.stages.filter((s) => s.status === 'completed').length;
      t.updatedAt = new Date().toISOString();
    });
  const { program, terminate } = createProcessRunner({
    logs,
    spawnProcess,
    timeoutMs,
    idleTimeoutMs,
    onActivity: (id, activity) => { const state = active.get(id); if (state) state.activity = activity; },
    isStopping: () => stopping,
    saveSession: (id, stageId, sessionId) => mutate(id, (task) => {
      task.stages.find(stage => stage.id === stageId).sessionId = sessionId;
      const key = sharedSessionKey(task, stageId);
      if (key && !task[key]) task[key] = sessionId;
      task.updatedAt = new Date().toISOString();
    }),
    parseEvent: getBackend('OpenCode').parseEvent,
  });
  async function launch(task) {
    if (stopping || starts.get(task.id)?.cancelled || task.status !== 'running') return;
    const settings = executionSettings(task, store.read(s => s.settings)),
      state = { child: null, cancelled: false, pauseRequested: false, sessionId: null };
    state.finished = new Promise((resolve) => (state.finish = resolve));
    active.set(task.id, state);
    let currentStage = null, installedWorkspace = null;
    try {
      if ((await resourceHash(task.agentBinding.root)).hash !== task.agentBinding.hash)
        throw executionError('Agent 快照已变化', 'version');
      if (stopping || state.cancelled) throw new Error('任务停止');
      const executable = await resolveExecutable();
      if (stopping || state.cancelled) throw new Error('任务停止');
      const workspace =
        task.resuming && task.workspace ? task.workspace : path.join(dataRoot, 'runs', task.id, randomUUID());
      const startedAt = new Date(),
        runId = path.basename(workspace);
      const deliveryInfo =
        task.resuming && task.delivery
          ? { directory: task.delivery, label: task.deliveryLabel || '' }
          : await createDeliveryDirectory(
              settings.output || path.join(path.dirname(dataRoot), 'outputs'),
              task.name,
              startedAt,
              task.mode === 'development' ? task.id : null,
            );
      const delivery = deliveryInfo.directory;
      await mkdir(path.join(workspace, 'work'), { recursive: true });
      const tempDirectory = path.join(workspace, 'work', 'tmp');
      await mkdir(tempDirectory, {recursive:true,mode:0o700});
      if (!inside(await realpath(workspace),await realpath(tempDirectory)))
        throw new Error('本轮临时目录越出工作目录');
      installedWorkspace = workspace;
      const executionEngineRoot = await installEngineSkill({
        workspace, source: engineRoot, expectedHash: task.capabilityBinding.engineHash, requireExisting: task.resuming,
      });
      state.installedWorkspace = workspace;
      await mkdir(delivery, { recursive: true });
      let sourcePath = task.sourceType === 'path' ? await realpath(task.source) : '';
      if (task.uploadId) {
        const upload = store.read().uploads.find((u) => u.id === task.uploadId);
        if (!upload) throw new Error('补充文档不存在');
        sourcePath = path.join(workspace, upload.name);
        await writeFile(sourcePath, await readFile(path.join(dataRoot, 'uploads', upload.id)));
      }
      const projectPath = task.mode === 'development' && task.target === 'existing' ? await realpath(task.project) : '';
      await mutate(task.id, (t) => {
        t.workspace = workspace;
        t.delivery = delivery;
        t.deliveryLabel = deliveryInfo.label;
        t.runId = runId;
        if (!task.resuming) {
          t.executions = [
            ...(t.executions || []),
            {
              runId,
              startedAt: startedAt.toISOString(),
              workspace,
              delivery,
              capabilityBinding: task.capabilityBinding,
              executionConfig: task.executionConfig,
              agentBinding: task.agentBinding,
            },
          ];
          t.startedAt = startedAt.toISOString();
          t.stages = createStages(t.mode);
          t.stage = 0;
          t.context = {};
          t.reviewSessionId = null;
          t.developmentSessionId = null;
          t.artifacts = [];
          t.excludedImages = [];
        }
        t.questions = [];
        t.waitingForVerificationPreparation = false;
      });
      let previous = taskOf(task.id).context || {};
      for (const initial of taskOf(task.id).stages) {
        if (state.cancelled || stopping) break;
        if (initial.status === 'completed') {
          await checkCheckpoint(initial);
          continue;
        }
        currentStage = initial.id;
        if (currentStage === 'verify' && task.mode === 'development' && stageValidator === validateStage) {
          const verificationCheck = await checkVerificationSettings(taskOf(task.id), settings, dataRoot);
          await mutate(task.id, t => {t.verificationCheck = verificationCheck;});
          const reason = verificationCheck.ok ? '' : verificationCheck.reason;
          if (reason) {
            await setStage(task.id, currentStage, s => {s.status = 'waiting'; s.summary = reason; s.error = null;});
            await mutate(task.id, t => {t.status = 'waiting'; t.currentStageId = currentStage; t.questions = [reason]; t.summary = reason; t.waitingForVerificationPreparation = true;});
            await logs.append(task.id, reason, {stageId: currentStage, runId});
            return;
          }
          await mutate(task.id, t => {t.waitingForVerificationPreparation = false;});
        }
        if (
          !taskOf(task.id)
            .stages.slice(
              0,
              taskOf(task.id).stages.findIndex((s) => s.id === currentStage),
            )
            .every((s) => s.status === 'completed')
        )
          throw new Error('前置阶段尚未完成');
        const recoveryReason = hasEmptyAssistantMessage(initial.error) ? 'empty_assistant_message'
          : classified(new Error(initial.error || '')).code === 'image_input' ? 'image_input' : null;
        let resetInvalidSession = Boolean(recoveryReason);
        if (resetInvalidSession) await mutate(task.id, t => {
          const key = sharedSessionKey(t, currentStage);
          const sessionId = (key && t[key]) || initial.sessionId;
          if (sessionId) t.sessionRecoveries = [...(t.sessionRecoveries || []), {
            stageId: currentStage, sessionId, reason: recoveryReason, at: new Date().toISOString(),
          }];
          if (key) t[key] = null;
          t.stages.find(stage => stage.id === currentStage).sessionId = null;
        });
        await setStage(task.id, currentStage, (s) => {
          s.status = 'running';
          s.startedAt = new Date().toISOString();
          s.endedAt = null;
          s.summary = '';
          s.error = null;
        });
        await mutate(task.id, (t) => {
          t.currentStageId = currentStage;
        });
        await logs.append(task.id, `开始阶段：${initial.name}`, { stageId: currentStage, runId });
        const stageDir = path.join(workspace, 'stages', currentStage);
        await mkdir(stageDir, { recursive: true });
        const resultFile = path.join(stageDir, 'result.json');
        const recoveryNote = '会话恢复说明：旧会话输入或历史已失效，本次建立新会话。先核对当前阶段已有草稿、证据、日志和前序检查点，仅补齐未完成工作。处理具体图片，无法读取时保留待核，不重复发送损坏附件；不采用未落盘的旧会话判断。工作目录：' + workspace;
        let savedResult;
        if (task.resuming && currentStage === 'evidence' && initial.status === 'failed' && initial.error?.startsWith('证据报告校验失败：')) {
          try {
            const candidate = JSON.parse(await readFile(resultFile, 'utf8'));
            assertStageResult(candidate, currentStage);
            if (candidate.status === 'completed') savedResult = candidate;
          } catch (error) {
            if (error.code !== 'ENOENT') await logs.append(task.id, '已保存的阶段结果不可复用，将重新执行证据核验。', { stageId: currentStage, runId });
          }
        }
        if (!savedResult) await unlink(resultFile).catch((e) => {
          if (e.code !== 'ENOENT') throw e;
        });
        const runScript = async (name, args, options = {}) => {
          await logs.append(task.id, `执行脚本：${name}`, { stageId: currentStage, runId });
          await program(
            {
              executable: process.execPath,
              args: [options.platform ? name : path.join(executionEngineRoot, 'scripts', name), ...args],
              cwd: workspace,
              env: { ...devecoEnvironment(settings), HARMONY_CUSTOM_SCENARIO: previous.resolve?.customScenarioPath || '' },
            },
            state,
            { id: task.id, stageId: currentStage, runId },
          );
        };
        let groupedReview = null;
        if (task.mode === 'review' && currentStage === 'quality' && previous.prepare?.preflightPath) {
          const preflight = JSON.parse(await readFile(previous.prepare.preflightPath, 'utf8'));
          if (['1.0', '2.0'].includes(preflight.reviewGroupingVersion)) {
            const {runReviewGroups, indexReviewSDK} = await import(pathToFileURL(path.join(executionEngineRoot, 'scripts/lib/review-groups.mjs')).href);
            const {supportsPreflightBatchRecords} = await import(pathToFileURL(path.join(executionEngineRoot, 'scripts/lib/review-submission.mjs')).href);
            const {loadCapability} = await import(pathToFileURL(path.join(executionEngineRoot, 'scripts/lib/capability-tools.mjs')).href);
            const capability = await loadCapability(executionEngineRoot, task.feature);
            const patterns = (capability.scenariosData.routes || []).flatMap(route => route.sdk?.requiredDeclarationGlobs || []);
            const sdkIndex = await indexReviewSDK(settings.sdk, patterns);
            const directory = path.join(stageDir, 'review-groups');
            const maximum = Number(store.read(s => s.settings).concurrency) || 1;
            const concurrency = Math.min(2, Math.max(1, maximum - active.size - externalActive.size - reviewExtraActive + 1));
            const extra = concurrency - 1; reviewExtraActive += extra;
            let released = false;
            const release = () => {
              if (released) return; released = true; reviewExtraActive -= extra;
              void serial(drain).catch(console.error);
            };
            await logs.append(task.id, `平台分组审查：按绑定版本生成并保存分组方案，独立 SDK 核验和跨组复核；当前并发 ${concurrency}。SDK ${sdkIndex.status}：${sdkIndex.reason}`, {stageId: currentStage, runId});
            try {
              groupedReview = await runReviewGroups({directory, preflight, sdkIndex, concurrency,
                identity: {engineHash: task.capabilityBinding.engineHash, agentHash: task.agentBinding.hash, model: settings.model},
                shouldStop: () => state.cancelled || stopping || state.pauseRequested,
                onGroupsComplete: release,
                log: message => logs.append(task.id, message, {stageId: currentStage, runId}),
                invoke: async ({job, directory: workerDirectory, contextPath}) => {
                  const workerState = {child: null, get cancelled() {return state.cancelled;}};
                  state.children ||= new Set(); state.children.add(workerState);
                  let permissionDenied = false;
                  const workerLogs = {append: (id, message, meta) => {
                    if (message.includes('当前阶段权限拒绝')) permissionDenied = true;
                    return logs.append(id, `[${job.id}] ${message}`, meta);
                  }};
                  const runner = createProcessRunner({logs: workerLogs, spawnProcess, timeoutMs, idleTimeoutMs,
                    isStopping: () => stopping, parseEvent: getBackend(settings.backend).parseEvent,
                    onActivity: (id, activity) => {state.activity = activity;},
                    saveSession: async (_id, _stage, sessionId) => writeFile(path.join(directory, `${job.id}-session.json`), JSON.stringify({sessionId, workerDirectory}), {mode: 0o600})});
                  try {
                    return await runReviewWorkerWithRecovery({directory:workerDirectory,
                      shouldStop:()=>state.cancelled || stopping || state.pauseRequested,
                      sessionId:()=>workerState.sessionId,
                      log:message=>workerLogs.append(task.id,message,{stageId:currentStage,runId}),
                      run:async ({databaseName,archive,promptSuffix=''})=>{
                        workerState.sessionId=null;
                        const command = getBackend(settings.backend).buildCommand({executable,
                          task: {...taskOf(task.id), stageId: currentStage, agentResourceRoot: task.agentBinding.root,
                            reviewWorker: {role: job.role, directory: workerDirectory, databaseName},
                            reviewReadOnlyPaths: [contextPath, path.join(directory, 'inputs'),...(archive?[archive]:[])],
                            allowedScripts: [], resuming: false, sessionId: null, allowProjectEdit: false},
                          settings, workspace, engineRoot: executionEngineRoot, sourcePath, delivery, tempDirectory,
                          prompt: `平台审查单元 ${job.id}（${job.role}）。先读取 ${contextPath}，按其中 documents、dependencies、previousAttempt 和 output 执行。只在本单元目录写 records.jsonl/result.json；不要输出整项任务的阶段结果。` +
                            ' 恢复契约：仅 previousAttempt.path 指向已校验结果时平台才继承记录，允许增量提交。若只有 contextPath/error 而没有 path，前次原始 records.jsonl 不会自动继承；即使错误要求只修复某行，也必须保留其他记录并重交完整集合。沿 previousAttempt.contextPath 逐轮读取 context.output.recordsPath，找回完整草稿、发现、证据、待核和 documentReviews；只修格式与缺项，不重新全量审查，不凭摘要编造已读。documentReviews 每篇须使用分配的文档 id、status（reviewed/partial/unreviewed/blocked）及非空 note，未读完还须 nextAction。' +
                            (supportsPreflightBatchRecords ? '' : ' 当前绑定版本的 JSONL 接收器要求集合对象逐项提供 id，不支持 preflightChecks.ids 批量行；批量排除须逐项写相同依据及各自 id，不修改结论或遗漏原文复核证据。若前次仅因格式失败，先读取 previousAttempt.contextPath 所指原输出目录中的 records.jsonl，保留全部已有发现、证据与阅读记录，只修复格式，不重新全量审查。')+promptSuffix});
                        await runner.program(command, workerState, {id: task.id, stageId: currentStage, runId, cli: true});
                        return {permissionDenied};
                      },
                    });
                  } finally {state.children.delete(workerState);}
                }});
              if (state.pauseRequested) throw Object.assign(new Error('分组审查已暂停；已完成结果保留'), {code: 'review_paused'});
              previous = {...previous, reviewGroups: {aggregatePath: groupedReview.aggregatePath, directory}};
            } finally {release();}
          }
        }
        const liveTask = taskOf(task.id);
        let result, checked;
        let repairError = resetInvalidSession ? null : initial.error;
        let sessionErrorRecoveries = 0, imageTransientRetries = 0;
        let excludedImage = null;
        let repairAttempt = 0;
        let automaticRecovery = false;
        const mayDiagnose = error => (['quality','evidence','criteria','implement','verify'].includes(currentStage) ||
          (currentStage === 'resolve' && task.scenarioSource === 'custom')) &&
          !state.cancelled && !stopping && !state.pauseRequested && repairAttempt < 2 &&
          !['checkpoint','version','storage','authentication','idle_timeout','timeout'].includes(classified(error).code);
        const recordRecovery = async error => {
          repairError = error.message;
          automaticRecovery = true;
          repairAttempt++;
          try {
            const original = await readFile(resultFile);
            await writeFile(path.join(stageDir, `recovery-${repairAttempt}-${randomUUID()}-result.json`), original, {mode:0o600,flag:'wx'});
          } catch (error) { if (error.code !== 'ENOENT') throw error; }
          await setStage(task.id,currentStage,s => {s.error=repairError;});
          await logs.append(task.id, `发生异常，交由模型判断能否安全处理（${repairAttempt}/2）：${repairError}`, {stageId:currentStage,runId});
        };
        for (;;) {
          if (state.cancelled || stopping) break;
          if (savedResult) {
            result = savedResult;
            savedResult = null;
            await logs.append(task.id, '重新校验已保存的报告与证据，通过后直接继续交付。', { stageId: currentStage, runId });
          } else if (currentStage === 'resolve' && task.scenarioSource !== 'custom') {
            const feature = (await loadCapabilities(executionEngineRoot)).features.find(item => item.id === task.feature);
            if (!feature || !task.scenarios?.length || task.scenarios.some(id => !feature.scenarios.some(scene => scene.id === id)))
              throw new Error('所选场景已变更，请重新配置任务');
            result = {stageId:currentStage,status:'completed',summary:'已由平台确认用户所选场景',
              data:{featureId:task.feature,scenarioIds:[...task.scenarios]}};
          } else if (currentStage === 'prepare') {
            let inputPath = sourcePath;
            let supplementPath = '';
            if (task.reviewScope === 'feature' || (!inputPath && task.sourceType !== 'url')) {
              const feature = (await loadCapabilities(executionEngineRoot)).features.find(item => item.id === task.feature);
              const documents = task.reviewScope === 'feature' ? task.reviewDocuments : feature?.reviewDocuments?.map(item => item.id);
              if (!documents?.length) throw new Error('该特性尚未配置审查文档，请先配置相关文档后重新创建任务');
              inputPath = path.join(workspace, 'work', 'review-source-snapshot');
              await runScript('snapshot-review-feature.mjs', ['--feature', task.feature, '--sources', documents.join(','), '--output-dir', inputPath]);
              if (task.reviewScope === 'feature' && task.sourceType !== 'none') {
                supplementPath = sourcePath;
                if (task.sourceType === 'url') {
                  supplementPath = path.join(workspace, 'work', 'review-supplement-snapshot');
                  await runScript('snapshot-url.mjs', [task.source, '--output-dir', supplementPath]);
                }
              }
            } else if (task.sourceType === 'url') {
              inputPath = path.join(workspace, 'work', 'review-source-snapshot');
              await runScript('snapshot-url.mjs', [task.source, '--output-dir', inputPath]);
            }
            result = { stageId: currentStage, status: 'completed', summary: '已由平台脚本准备审查输入', data: { featureId: task.feature, inputPath,
              ...(supplementPath ? {supplementPath} : {}) } };
          } else if (currentStage === 'freeze') {
            const frozenDirectory = path.join(workspace, 'work', 'frozen');
            await runScript('freeze-snapshot.mjs', [
              '--feature',
              task.feature,
              '--scenario',
              task.scenarios.join(','),
              '--work-dir',
              path.join(workspace, 'work'),
              '--output',
              frozenDirectory,
            ]);
            result = {
              stageId: currentStage,
              status: 'completed',
              summary: '本轮官网快照已冻结',
              data: { frozenDirectory },
            };
          } else if (currentStage === 'deliver')
            result = { stageId: currentStage, status: 'completed', summary: '报告交付', data: {} };
          else {
            if (currentStage === 'criteria') {
              previous = { ...previous, criteriaMaterials: {} };
              for (const id of task.scenarios) {
                const output = path.join(workspace, 'work', 'criteria-materials');
                await runScript('derive-criteria.mjs', [
                  'materials',
                  '--feature',
                  task.feature,
                  '--scenario',
                  id,
                  '--frozen',
                  previous.freeze.frozenDirectory,
                  '--output',
                  output,
                ]);
                previous.criteriaMaterials[id] = path.join(output, `materials-${id}.json`);
              }
            }
            let prompt = stagePrompt({
              task: liveTask,
              stage: { ...initial, error: repairError },
              context: previous,
              engineRoot: executionEngineRoot,
              workspace,
              delivery,
              sourcePath,
              projectPath,
              resultFile,
              automaticRecovery,
            });
            if (resetInvalidSession) prompt += '\n\n' + recoveryNote;
            let excludedImages = taskOf(task.id).excludedImages || [];
            if (excludedImages.length) {
              const inspected = await Promise.all(excludedImages.map(item => inspectImageFailure(`failed to decode image "${item.path}"`,[workspace,delivery])));
              const retained = excludedImages.filter((item,index) => inspected[index]?.status !== 'valid');
              if (retained.length !== excludedImages.length) {
                await mutate(task.id,t => {t.excludedImages = retained;});
                excludedImages = retained;
              }
              if (excludedImages.length) prompt += '\n以下图片无法安全解码，禁止读取或发送，记录来源并将相关内容标记为待核：\n' + excludedImages.map(item=>item.path).join('\n');
            }
            await writeFile(path.join(stageDir, 'prompt.txt'), prompt, { mode: 0o600 });
            const resumedStage = task.resuming && ['waiting', 'failed', 'interrupted'].includes(initial.status);
            const continuousReview = isContinuousReview(task, currentStage);
            const sessionKey = sharedSessionKey(task, currentStage);
            const sessionId = resetInvalidSession ? null : sessionKey
              ? taskOf(task.id)[sessionKey] || (resumedStage ? initial.sessionId : null)
              : resumedStage && !resetInvalidSession ? initial.sessionId : null;
            if (resetInvalidSession) await logs.append(task.id, recoveryNote, { stageId: currentStage, runId });
            const preparation = taskOf(task.id).verificationPreparation;
            const protectedPaths = excludedImages.flatMap(item => [item.path,item.reportedPath].filter(Boolean));
            const signingManifests = {};
            for (const demo of taskDemos(taskOf(task.id))) {
              const demoId = taskOf(task.id).context?.implement?.demos ? demo.demoId : undefined;
              const signing = demoId ? preparation?.signingByDemo?.[demoId] : preparation?.signing;
              if (signing?.status !== 'configured') continue;
              const manifest = signingManifestPath(dataRoot, task.id, demoId);
              signingManifests[demo.project] = manifest;
              const reference = JSON.parse(await readFile(manifest, 'utf8'));
              const identity = await signingIdentity(manifest);
              protectedPaths.push(manifest, reference.source, ...['certpath', 'storeFile', 'profile'].map(key => identity.signing.material[key]));
            }
            const command = getBackend(settings.backend).buildCommand({
              executable,
              task: {
                ...liveTask,
                stageId: currentStage,
                agentResourceRoot: task.agentBinding.root,
                resuming: !!sessionId,
                sessionId,
                protectedPaths,
                reviewReadOnlyPaths: previous.reviewGroups?.directory ? [previous.reviewGroups.directory] : [],
                allowProjectEdit: currentStage === 'implement' && !automaticRecovery,
                recoveryReadOnly: automaticRecovery,
                allowedScripts:
                  automaticRecovery ? (currentStage === 'implement' ? ['validate-implementation.mjs', 'validate-demo-source.mjs'] : []) : currentStage === 'verify'
                    ? ['verify-development.mjs', 'list-installed-emulators.mjs', 'record-build-diagnosis.mjs']
                    : currentStage === 'implement'
                      ? [
                          'snapshot-project-files.mjs',
                          'prepare-demo-output.mjs',
                          'validate-demo-source.mjs',
                          'validate-implementation.mjs',
                          'install-immersive-light-backing.mjs',
                          'validate-immersive-light-background.mjs',
                        ]
                      : continuousReview
                        ? ['snapshot-url.mjs', 'fetch-doc.mjs', 'prepare-review.mjs', 'extract-json.mjs', 'precheck-review-report.mjs']
                        : [],
              },
              settings,
              workspace,
              engineRoot: executionEngineRoot,
              sourcePath,
              projectPath: previous.implement?.project || projectPath,
              delivery,
              prompt,
              tempDirectory,
            });
            const prepared = taskOf(task.id).verificationPreparation;
            command.env = { ...command.env, HARMONY_CUSTOM_SCENARIO: previous.resolve?.customScenarioPath || '',
              HARMONY_SIGNING_MANIFEST: !liveTask.context?.implement?.demos && prepared?.signing?.status === 'configured' ? signingManifestPath(dataRoot, task.id) : '',
              HARMONY_SIGNING_MANIFESTS: JSON.stringify(signingManifests) };
            if (currentStage === 'verify' && prepared) {
              command.env.HARMONY_VERIFICATION_CONTEXT = JSON.stringify({kind: prepared.kind, serial: prepared.device?.serial || null});
            }
            await logs.append(task.id, '调用 OpenCode；模型：' + settings.model, { stageId: currentStage, runId });
            if (continuousReview && !sessionId) await logs.append(task.id, '已载入平台自身 skill 与审查规则，开始持续审查会话。', { stageId: currentStage, runId });
            if (continuousReview && sessionId) await logs.append(task.id, '沿用完整审查会话，继续对照原文与技术证据。', { stageId: currentStage, runId });
            if (sessionKey === 'developmentSessionId' && sessionId) await logs.append(task.id,
              '复用开发会话上下文；本次仅开放当前阶段权限，前序检查点仍只读。', {stageId:currentStage,runId});
            state.sessionId = null;
            if (repairAttempt) await unlink(resultFile).catch(error => {if(error.code !== 'ENOENT')throw error;});
            try {
              await program(command, state, { id: task.id, stageId: currentStage, runId, cli: true });
            } catch (error) {
              const imageError = classified(error).code === 'image_input' || temporaryImageFailure(error.message) ||
                (imageTransientRetries > 0 && sessionErrorRecoveries === 0);
              const image = imageError ? await inspectImageFailure(error.message,[workspace,delivery]) : null;
              if (image?.status === 'invalid') {
                excludedImage = image.file;
                automaticRecovery = true;
                await mutate(task.id,t => {
                  t.excludedImages ||= [];
                  if (!t.excludedImages.some(item => item.path === image.file))
                    t.excludedImages.push({path:image.file,reportedPath:image.reportedPath,stageId:currentStage,reason:'invalid_image',at:new Date().toISOString()});
                });
              }
              if (image?.status === 'valid' && temporaryImageFailure(error.message) && imageTransientRetries === 0 && (state.sessionId || sessionId) &&
                  !state.cancelled && !stopping && !state.pauseRequested) {
                imageTransientRetries++;
                automaticRecovery = true;
                try {
                  const previousResult = await readFile(resultFile);
                  await writeFile(path.join(stageDir, `image-retry-${randomUUID()}-result.json`),previousResult,{mode:0o600,flag:'wx'});
                } catch (error) {if(error.code !== 'ENOENT') throw error;}
                await logs.append(task.id,'图片文件校验通过，接口出现临时故障；等待后使用原会话重试一次。',{stageId:currentStage,runId});
                await new Promise(resolve=>setTimeout(resolve,1000));
                if (state.cancelled || stopping || state.pauseRequested) throw error;
                continue;
              }
              const reason = hasEmptyAssistantMessage(error.message) ? 'empty_assistant_message'
                : imageError ? 'image_input' : null;
              if (reason && sessionErrorRecoveries >= 1) throw error;
              if (!reason) {
                // Device side effects may already have occurred; recovery is read-only.
                if (!mayDiagnose(error)) throw error;
                await recordRecovery(error);
                continue;
              }
              if (state.cancelled || stopping || state.pauseRequested) throw error;
              sessionErrorRecoveries++;
              const rejectedSession = state.sessionId || sessionId;
              await mutate(task.id, t => {
                t.sessionRecoveries = [...(t.sessionRecoveries || []), {
                  stageId:currentStage, sessionId:rejectedSession || null,
                  reason, automatic:true, at:new Date().toISOString(),
                }];
                if (sessionKey) t[sessionKey] = null;
                t.stages.find(stage => stage.id === currentStage).sessionId = null;
              });
              state.sessionId = null;
              resetInvalidSession = true;
              repairError = null;
              if (reason === 'image_input' && currentStage === 'verify') automaticRecovery = true;
              if (reason === 'image_input') {
                try {
                  const previousResult = await readFile(resultFile);
                  await writeFile(path.join(stageDir, `image-recovery-${randomUUID()}-result.json`),previousResult,{mode:0o600,flag:'wx'});
                } catch (error) {if(error.code !== 'ENOENT') throw error;}
              }
              await unlink(resultFile).catch(error => {if(error.code !== 'ENOENT')throw error;});
              await logs.append(task.id,
                (reason === 'image_input' ? (excludedImage ? '图片内容校验失败，已禁止继续读取并隔离旧会话：' + excludedImage : '图片来源或错误性质无法确认，已隔离旧会话') : '检测到空 assistant 消息，自动更换会话') +
                '，恢复当前阶段（1/1）；保留工程、已有证据及前序检查点，不重复发送损坏附件。',
                {stageId:currentStage,runId});
              continue;
            }
            if (sessionKey && (!state.sessionId || (sessionId && state.sessionId !== sessionId)))
              throw executionError(`${continuousReview ? '审查' : '开发'}会话未连续保存，停止推进检查点；请检查 OpenCode 会话支持。`, 'contract');
            try { result = JSON.parse(await readFile(resultFile, 'utf8')); }
            catch (error) {
              if (!mayDiagnose(error)) throw error;
              await recordRecovery(error);
              continue;
            }
          }
          // 安装/恢复已校验 Skill；阶段结果返回后统一检查，供本次校验和下一阶段交接使用。
          await verifyEngineSnapshot(executionEngineRoot, task.capabilityBinding.engineHash);
          if ((await resourceHash(task.agentBinding.root)).hash !== task.agentBinding.hash)
            throw executionError('Agent 快照已变化', 'version');
          assertStageResult(result, currentStage);
          for (const checkpoint of taskOf(task.id).stages)
            if (checkpoint.status === 'completed') await checkCheckpoint(checkpoint);
          if (result.status === 'failed' && !automaticRecovery) {
            const error = new Error(result.summary);
            if (mayDiagnose(error)) {
              await recordRecovery(error);
              continue;
            }
          }
          if (result.status === 'failed' && automaticRecovery) result = {...result,status:'waiting',questions:result.questions?.length ? result.questions : [result.summary]};
          if (result.status !== 'completed') {
            await setStage(task.id, currentStage, (s) => {
              s.status = result.status;
              s.summary = result.summary;
              s.endedAt = new Date().toISOString();
              s.durationMs = Date.parse(s.endedAt) - Date.parse(s.startedAt);
            });
            await mutate(task.id, (t) => {
              t.status = result.status;
              if (result.status === 'failed')
                t.errorInfo = { ...classified(new Error(result.summary), 'contract'), stageId: currentStage };
              t.questions = result.questions || [];
              t.summary = result.summary;
            });
            await logs.append(task.id, result.summary, {
              stageId: currentStage,
              runId,
              level: result.status === 'failed' ? 'error' : 'info',
            });
            return;
          }
          try {
            if (groupedReview) result.data = {...result.data, reviewGroupsPath: groupedReview.aggregatePath};
            checked = await stageValidator({
              task: liveTask,
              stage: initial,
              data: result.data,
              previous,
              engineRoot: executionEngineRoot,
              workspace,
              delivery,
              sourcePath,
              runScript,
              validateReports: validateResult,
            });
          } catch (error) {
            if (classified(error).code === 'unknown') error.codeCategory = 'contract';
            const repairable = (currentStage === 'evidence' && error.reportValidation) || (currentStage === 'implement' && error.implementationCompile);
            if (!repairable) {
              if (!mayDiagnose(error)) throw error;
              await recordRecovery(error);
              continue;
            }
            if (repairAttempt >= 2 || state.cancelled || stopping || state.pauseRequested) throw error;
            repairError = error.message;
            await setStage(task.id, currentStage, (s) => { s.error = repairError; });
            await logs.append(task.id, `${currentStage === 'implement' ? '实施真实编译失败' : '证据报告未通过校验'}，自动修复 ${repairAttempt + 1}/2：${repairError}`, { stageId: currentStage, runId });
            repairAttempt++;
            continue;
          }
          break;
        }

        if (state.cancelled || stopping) break;
        if (currentStage === 'deliver' && checked.data.artifacts.length) {
          const live = taskOf(task.id);
          const packaged = await packageDelivery({ task: live, artifacts: checked.data.artifacts });
          checked.data.artifacts.push(packaged);
          checked.outputs = [...checked.outputs, ...(await checkpointOutputs([packaged.path], [delivery]))];
        }
        if (state.cancelled || stopping) break;
        previous = { ...previous, [currentStage]: checked.data };
        await mutate(task.id, (t) => {
          const s = t.stages.find((s) => s.id === currentStage);
          s.status = 'completed';
          s.error = null;
          s.summary = result.summary;
          s.outputs = checked.outputs;
          s.endedAt = new Date().toISOString();
          s.durationMs = Date.parse(s.endedAt) - Date.parse(s.startedAt);
          t.context = previous;
          t.stage = t.stages.filter((s) => s.status === 'completed').length;
          t.updatedAt = s.endedAt;
          if (currentStage === 'implement') t.resultProject = checked.data.project;
          if (currentStage === 'deliver') {
            t.artifacts = checked.data.artifacts;
            t.summary = checked.data.result.summary;
          }
        });
        await logs.append(task.id, `阶段完成并通过校验：${initial.name}`, { stageId: currentStage, runId });
        if (state.pauseRequested && currentStage !== taskOf(task.id).stages.at(-1).id) {
          await mutate(task.id, (t) => {
            t.status = 'paused';
            t.pausedAt = new Date().toISOString();
            t.updatedAt = t.pausedAt;
          });
          await logs.append(task.id, '当前阶段已完成并通过校验，任务已暂停；恢复将从下一阶段继续。', {
            stageId: currentStage,
            runId,
          });
          return;
        }
      }
      if (!state.cancelled && !stopping)
        await mutate(task.id, (t) => {
          t.status = 'done';
          t.currentStageId = null;
          t.updatedAt = new Date().toISOString();
        });
    } catch (error) {
      if (error.code === 'review_paused' && state.pauseRequested && !state.cancelled && !stopping) {
        await setStage(task.id, currentStage, stage => {stage.status = 'interrupted'; stage.summary = error.message;});
        await mutate(task.id, task => {task.status = 'paused'; task.summary = error.message;});
        await logs.append(task.id, error.message, {stageId: currentStage, runId: taskOf(task.id)?.runId});
        return;
      }
      if (!state.cancelled && !stopping) {
        if (currentStage)
          await setStage(task.id, currentStage, (s) => {
            s.status = 'failed';
            s.error = error.message;
            s.endedAt = new Date().toISOString();
            s.durationMs = Date.parse(s.endedAt) - Date.parse(s.startedAt);
          });
        await mutate(task.id, (t) => {
          t.status = 'failed';
          t.errorInfo = { ...classified(error), stageId: currentStage };
          t.summary = error.message;
          t.updatedAt = new Date().toISOString();
        });
        await logs.append(task.id, '执行失败：' + error.message, {
          stageId: currentStage,
          runId: taskOf(task.id)?.runId,
          level: 'error',
        });
      }
    } finally {
      if (state.cancelled) {
        await mutate(task.id, (t) => {
          t.status = stopping ? 'interrupted' : 'cancelled';
          t.updatedAt = new Date().toISOString();
          for (const stage of t.stages || [])
            if (stage.status === 'running') {
              stage.status = stopping ? 'interrupted' : 'cancelled';
              stage.endedAt = t.updatedAt;
              stage.durationMs = Date.parse(stage.endedAt) - Date.parse(stage.startedAt);
            }
        });
        await logs.append(
          task.id,
          stopping ? '平台关闭，任务已停止。' : '进程已退出，任务已取消；已发生的工程改动保留。',
          { stageId: currentStage },
        );
      }
      if (installedWorkspace && (!canResume(taskOf(task.id)) || taskOf(task.id).workspace !== installedWorkspace)) {
        await removeEngineSkill(installedWorkspace).catch((error) =>
          logs.append(task.id, '清理任务 skill 失败：' + error.message, { level: 'error' }));
      }
      clearTimeout(state.killTimer);
      await mutate(task.id, t => { delete t.projectAccess; });
      active.delete(task.id);
      state.finish();
      void serial(async () => {
        await collectTaskSkills();
        if (!stopping) await drain();
      }).catch(console.error);
    }
  }
  async function drain() {
    if (stopping) return;
    const maximum = Number(store.read(s => s.settings).concurrency) || 1;
    const admitExternal = () => {
      while (externalQueue.length && active.size + externalActive.size + reviewExtraActive < maximum) {
        const request = externalQueue.shift();
        if (request.controller.signal.aborted) continue;
        externalActive.add(request);
        preferExternal = false;
        request.finished = Promise.resolve().then(() => request.run(request.controller.signal))
          .then(request.resolve, request.reject).finally(() => {
            externalActive.delete(request);
            request.cleanup();
            void serial(drain).catch(console.error);
          });
      }
    };
    if (preferExternal) admitExternal();
    for (const task of store
      .read()
      .tasks.filter((t) => t.status === 'queued')
      .reverse()) {
      if (stopping || active.size + externalActive.size + reviewExtraActive >= maximum) break;
      if (active.has(task.id)) continue;
      const acquired = await store.update(async s => {
        const current = s.tasks.find(item => item.id === task.id);
        if (stopping || !current || current.status !== 'queued' || current.preparationBusy) return false;
        try { await acquireProjectAccess(s, current, 'execution'); }
        catch (error) {
          if (error.projectConflict) return false;
          current.status = 'failed';
          current.summary = '工程占用检查失败：' + error.message;
          current.errorInfo = classified(error);
          current.updatedAt = new Date().toISOString();
          return {error:current.summary};
        }
        if (stopping) { delete current.projectAccess; return false; }
        current.status = 'running';
        current.updatedAt = new Date().toISOString();
        return true;
      });
      if (acquired?.error) await logs.append(task.id, acquired.error, {level:'error'});
      else if (acquired) {
        const current = taskOf(task.id);
        if (stopping || starts.get(task.id)?.cancelled || current.status !== 'running') {
          await mutate(task.id, task => {
            if (task.status === 'running') task.status = stopping ? 'interrupted' : 'cancelled';
            delete task.projectAccess;
          });
        } else { preferExternal = true; void launch(current); }
      }
    }
    admitExternal();
  }
  return {
    logStore: logs,
    // Admission is shared with task workers; callers release the slot after each AI batch.
    withExecutionSlot(run, { signal } = {}) {
      if (stopping || signal?.aborted) return Promise.reject(new Error('任务已停止'));
      return new Promise((resolve, reject) => {
        const controller = new AbortController();
        const request = { run, resolve, reject, controller, cleanup: () => signal?.removeEventListener('abort', abort) };
        const abort = () => {
          controller.abort();
          const index = externalQueue.indexOf(request);
          if (index >= 0) { externalQueue.splice(index, 1); request.cleanup(); reject(new Error('任务已取消')); }
        };
        signal?.addEventListener('abort', abort, { once: true });
        externalQueue.push(request);
        void serial(drain).catch(reject);
      });
    },
    reschedule: () => serial(drain),
    async probe(id) {
      const task = taskOf(id);
      if (!task) fail('任务不存在', 404);
      return probeModel(await resolveExecutable(), taskModelSettings(store.read(s => s.settings), task).model);
    },
    activity: (id) => active.get(id)?.activity || null,
    async preflight(id) {
      const task = id ? taskOf(id) : undefined;
      if (id && !task) fail('任务不存在', 404);
      const bound = canResume(task) || ['queued','running','pausing','cancelling'].includes(task?.status);
      const boundWorkspace = canResume(task) || task?.resuming ? task?.workspace : active.get(id)?.installedWorkspace;
      const inspectionRoot = bound && boundWorkspace ? await verifyBoundSnapshots({...task, workspace:boundWorkspace}) : engineRoot;
      return preflightChecker({
        task,
        settings: executionSettings(bound ? task : null, store.read(s => s.settings)),
        engineRoot: inspectionRoot,
        dataRoot,
        resolveExecutable,
        uploads: store.read().uploads,
      });
    },
    pause(id) {
      return serial(async () => {
        const task = taskOf(id);
        if (!task) fail('任务不存在', 404);
        if (task.status === 'paused' || task.status === 'pausing') return task;
        if (!['running', 'queued'].includes(task.status)) fail('仅运行中或排队任务可以暂停');
        const state = active.get(id);
        if (state) state.pauseRequested = true;
        await mutate(id, (t) => {
          t.status = state ? 'pausing' : 'paused';
          t.resuming = Boolean(t.workspace);
          t.updatedAt = new Date().toISOString();
        });
        await logs.append(id, state ? '已请求暂停，将在当前阶段通过校验后暂停。' : '排队任务已暂停。');
        return taskOf(id);
      });
    },
    async health() {
      try {
        return {
          executorConnected: true,
          backend: 'OpenCode',
          executable: await resolveExecutable(),
          active: active.size + externalActive.size,
          onboardingActive: externalActive.size,
        };
      } catch (error) {
        return { executorConnected: false, error: error.message };
      }
    },
    run(id, reply, { restart = false } = {}) {
      if (starts.has(id)) return Promise.reject(Object.assign(new Error('任务正在准备执行，请等待预检结束'), {status:409}));
      const request = { cancelled:false };
      starts.set(id, request);
      const assertRequested = () => {
        if (stopping) fail('服务正在关闭');
        if (request.cancelled) fail('本次执行已取消');
      };
      return serial(async () => {
        assertRequested();
        const task = taskOf(id);
        if (!task) fail('任务不存在', 404);
        if (
          active.has(id) || task.preparationBusy ||
          !['pending', 'failed', 'waiting', 'interrupted', 'cancelled', 'paused'].includes(task.status)
        )
          fail('任务已运行或已完成');
        if (task.signingPreparation) fail('该任务正在准备原工程签名，请先保存验证设置或放弃签名准备后再执行', 409);
        const resuming = !restart && canResume(task);
        let runEngineRoot = engineRoot;
        if (resuming) {
          try {
            runEngineRoot = await verifyBoundSnapshots(task);
          } catch (error) {
            await mutate(id, (t) => { t.errorInfo = classified(error, 'version'); });
            fail(error.message, 409);
          }
        }
        const check = await preflightChecker({
          task,
          settings: executionSettings(resuming ? task : null, store.read(s => s.settings)),
          engineRoot: runEngineRoot,
          dataRoot,
          resolveExecutable,
          uploads: store.read().uploads,
        });
        assertRequested();
        await mutate(id, (t) => {
          t.preflight = check;
        });
        if (!check.ok) {
          const message = check.checks
            .filter((c) => c.status === 'error')
            .map((c) => c.name + '：' + c.message)
            .join('；');
          await mutate(id, (t) => {
            t.errorInfo = classified(new Error(message), 'preflight');
          });
          fail(message, 400);
        }
        // 复用预检已解析的 CLI 路径与能力注册表；后端、SKILL.md、场景有效性均由预检覆盖。
        // 进程启动前的时效性由 launch 内的 resolveExecutable 与逐阶段快照/资源哈希校验保障。
        const capabilities = check.resolved?.capabilities || (await loadCapabilities(runEngineRoot));
        if (task.feature) {
          const feature = capabilities.features.find((f) => f.id === task.feature);
          if (
            !feature ||
            (task.mode === 'development' &&
              (feature.status !== 'ready' || (task.scenarioSource !== 'custom' && task.scenarios.some((id) => !feature.scenarios.some((s) => s.id === id)))))
          )
            fail('特性或场景已变更，请重新配置任务', 400);
        }
        let project = task.project;
        if (task.target === 'existing') {
          project = await realpath(task.project).catch(() => fail('目标工程不存在', 400));
          if (
            !(await stat(project)).isDirectory() ||
            [engineRoot, dataRoot].some((root) => inside(root, project) || inside(project, root))
          )
            fail('业务工程路径无效或与平台目录重叠', 400);
        }
        if (!restart && task.status === 'waiting' && (!reply || !reply.trim()) &&
          !task.waitingForVerificationPreparation) fail('请先回答待处理问题', 400);
        assertRequested();
        if (resuming)
          for (const stage of task.stages) if (stage.status === 'completed') {
            try { await checkCheckpoint(stage); }
            catch (error) {
              if (task.mode !== 'development' || stage.id !== 'implement' ||
                  task.stages.some(item => ['verify', 'deliver'].includes(item.id) && item.status === 'completed')) throw error;
              await store.update(async s => {
                assertRequested();
                const current = s.tasks.find(item => item.id === id);
                if (current.preparationBusy || current.signingPreparation) fail('请先完成签名准备或验证设置', 409);
                await acquireProjectAccess(s, current, 'execution');
              });
              try {
                const rechecked = await revalidateImplementationCheckpoint(task, stageValidator);
                await mutate(id, current => {
                  current.stages.find(item => item.id === 'implement').outputs = rechecked.outputs;
                  if (rechecked.data) current.context.implement = rechecked.data;
                });
              } finally {
                await mutate(id, current => { delete current.projectAccess; });
                await drain();
              }
              await logs.append(id, '现有工程已重新通过实施校验，实施检查点已更新；保留工程并继续构建运行。', {stageId:'implement', runId:task.runId});
            }
          }
        assertRequested();
        const agentBinding = resuming ? task.agentBinding : await bindResources(task.mode, dataRoot);
        if (
          resuming &&
          (!agentBinding ||
            (await resourceHash(agentBinding.root)).hash !== agentBinding.hash)
        )
          fail('Agent 快照缺失或已变化，请使用当前版本重新执行', 409);
        const configuration = resuming
          ? task.executionConfig
          : structuredClone(taskModelSettings(store.read(s => s.settings), task));
        const executionConfig = {...configuration};
        if (check.resolved?.buildEnvironment) {
          executionConfig.buildEnvironment = check.resolved.buildEnvironment;
          executionConfig.sdk = executionConfig.buildEnvironment.sdk;
          executionConfig.studio = executionConfig.buildEnvironment.studio;
        }
        const binding = resuming ? task.capabilityBinding
          : await bindEngine({ engineRoot, capabilities, platformVersion });
        await mutate(id, (t) => {
          assertRequested();
          if (t.preparationBusy || t.signingPreparation) fail('请先完成签名准备或验证设置', 409);
          if (!isDeepStrictEqual(t.executionConfig,task.executionConfig) ||
              !isDeepStrictEqual(t.verificationPreparation,task.verificationPreparation))
            fail('验证设置在预检期间发生变化，请重新开始执行，以使用已确认环境', 409);
          if (restart) delete t.verificationRuntime;
          t.resuming = resuming;
          t.agentBinding = agentBinding;
          t.executionConfig = executionConfig;
          t.capabilityBinding = binding;
          t.errorInfo = null;
          t.project = project;
          t.status = 'queued';
          t.questions = [];
          if (reply) t.userReplies = [...(t.userReplies || []), reply];
          t.updatedAt = new Date().toISOString();
        });
        await logs.append(id, '任务已进入执行队列。');
        await collectTaskSkills();
        await drain();
        return taskOf(id);
      }).finally(() => starts.delete(id));
    },
    async cancel(id) {
      if (stopping) fail('服务正在关闭');
      let state, cancellation, unchanged = false;
      try { await store.update(s => {
        const task = s.tasks.find(task => task.id === id);
        if (!task) fail('任务不存在', 404);
        if (task.preparationBusy) fail('验证设置正在保存，请等待操作结束后再取消', 409);
        if (task.status === 'done') fail('已完成任务不可取消');
        const request = starts.get(id);
        if (request) request.cancelled = true;
        else {
          // Cover the gap between acquiring a queued task and registering its
          // worker, including the asynchronous state-file write.
          cancellation = {cancelled:true}; starts.set(id,cancellation);
        }
        if ((task.status === 'cancelled' && !task.signingPreparation) || task.status === 'cancelling') { unchanged = true; return; }
        state = active.get(id);
        task.status = state ? 'cancelling' : 'cancelled';
        if (!state) delete task.signingPreparation;
        task.updatedAt = new Date().toISOString();
        if (state) { state.cancelled = true; terminate(state); }
      }); } finally {
        if (cancellation && starts.get(id) === cancellation) starts.delete(id);
      }
      if (unchanged) return taskOf(id);
      await logs.append(id, state ? '正在终止当前阶段进程，等待退出。' : '排队或待处理任务已取消。');
      if (!state) {
        // Cleanup stays ordered with starts, but cancellation never waits for
        // another task's slow preflight. Idle cancellation still cleans up now.
        const cleanup = serial(async () => { await collectTaskSkills(); await drain(); });
        if (starts.size) void cleanup.catch(console.error);
        else await cleanup;
      }
      return taskOf(id);
    },
    remove(id) {
      return serial(async () => {
        const task = taskOf(id);
        if (!task) fail('任务不存在', 404);
        const state = active.get(id);
        if (state && task.status === 'cancelled' && !state.child) await state.finished;
        if (active.has(id) || ['running', 'queued', 'cancelling', 'pausing'].includes(task.status))
          fail('请先取消任务，确认终止后再删除', 409);
        const dropUpload = await store.update(async (s) => {
          if (s.tasks.find(item => item.id === id)?.preparationBusy) fail('验证设置正在保存，请等待操作结束后再删除', 409);
          // Keep the task retryable if removing its signing data fails.
          await rm(path.join(dataRoot, 'verification', id), { recursive: true, force: true });
          s.tasks = s.tasks.filter((t) => t.id !== id);
          if (
            task.uploadId &&
            s.uploads.some((u) => u.id === task.uploadId) &&
            !s.tasks.some((t) => t.uploadId === task.uploadId)
          ) {
            s.uploads = s.uploads.filter((u) => u.id !== task.uploadId);
            return task.uploadId;
          }
          return '';
        });
        const remaining = store.read().tasks;
        await pruneAgentSnapshots(
          dataRoot,
          remaining.flatMap((t) => [t.agentBinding?.root, ...(t.executions || []).map((e) => e.agentBinding?.root)]),
        );
        await logs.remove(id);
        await rm(path.join(dataRoot, 'runs', id), { recursive: true, force: true });
        if (dropUpload)
          await unlink(path.join(dataRoot, 'uploads', dropUpload)).catch((e) => {
            if (e.code !== 'ENOENT') throw e;
          });
        await drain();
        return { id };
      });
    },
    async shutdown() {
      stopping = true;
      for (const request of externalQueue.splice(0)) { request.controller.abort(); request.cleanup(); request.reject(new Error('服务正在停止')); }
      for (const request of externalActive) request.controller.abort();
      await Promise.all([...externalActive].map(request => request.finished));
      // Drain in-flight acquisitions before taking the final worker snapshot.
      await queue;
      const running = [...active.values()];
      for (const [id, state] of active) {
        state.cancelled = true;
        terminate(state);
      }
      if (store.read(s => s.tasks.some(task => active.has(task.id) || ['queued','running'].includes(task.status)))) await store.update(s => {
        for (const task of s.tasks) {
          if (active.has(task.id)) task.status = 'cancelling';
          else if (['queued', 'running'].includes(task.status)) {
            task.status = 'interrupted';
            for (const stage of task.stages || []) if (stage.status === 'running') stage.status = 'interrupted';
          }
        }
      });
      await Promise.all(running.map((s) => s.finished));
      await queue;
      await logs.flush();
    },
  };
}
