#!/usr/bin/env node

import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { access, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import JSON5 from 'json5';
import { loadCapability, resolveScenario, resolveScenarios } from "./lib/capability-tools.mjs";
import {
  inspectDevelopmentProject,
  runStaticScenarioChecks,
  sdkCheckFromInspection,
} from "./lib/development-project.mjs";
import { compareFileBaseline } from "./snapshot-project-files.mjs";
import { deriveDevelopmentVerdict } from "./validate-development-report.mjs";
import { renderDevelopmentReport } from "./render-development-report.mjs";
import { resolveFeatureOutputDirectory } from "./lib/report-output.mjs";
import { buildImplementationTrace } from "./lib/implementation-trace.mjs";
import { resolveArtifactsRoot } from "./lib/artifacts-dir.mjs";
import { validateImplementation } from "./validate-implementation.mjs";
import { runHvigorBuild } from "./lib/hvigor-build.mjs";
import { buildFingerprint, decideBuild, toolchainIdentity, readBuildState, writeBuildState } from "./variant-build-decision.mjs";
import { signingIdentity, projectSigningIdentity } from './lib/signing-build.mjs';
import { OPTIONAL_ACTIONS, validateOptionalStep, runOptionalStep, runSystemKey } from './lib/optional-navigation.mjs';
import {parseDevecoJson,parseDevecoLayout} from './lib/deveco-output.mjs';
import {listConnectedDevices,resolveHdc} from './list-connected-devices.mjs';
import {formatCommandEvidence} from './lib/command-output.mjs';
import {runDeviceCommand, deviceCommandDiagnostics,installAndLaunch} from './lib/device-command.mjs';
import {captureDeviceScreenshot} from './lib/device-screenshot.mjs';

const execFileAsync = promisify(execFile);

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function withinDirectory(root, target) {
  const value = relative(resolve(root), resolve(target));
  return value === "" || (!value.startsWith(`..${sep}`) && value !== ".." && !isAbsolute(value));
}

async function sha256File(path) {
  return createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
}

export async function installationPackage(request, inspection) {
  const product = request.product ?? inspection.product.selected.name;
  const paths = [];
  for (const module of inspection.modules.filter(item => ['entry','feature','shared'].includes(item.type))) {
    const base = join(request.project,module.path,'build',product);
    const outputs = join(base,'outputs');
    if (!(await exists(outputs))) continue;
    for (const file of await readdir(outputs,{recursive:true}))
      if (/\.(hap|hsp)$/.test(file)) paths.push(join(outputs,file));
    const metadata = join(base,'intermediates',module.type === 'shared' ? 'hsp_metadata' : 'hap_metadata');
    if (await exists(metadata)) for (const file of await readdir(metadata,{recursive:true})) {
      if (!file.endsWith('output_metadata.json')) continue;
      const records = JSON5.parse(await readFile(join(metadata,file),'utf8'));
      for (const record of [records].flat()) for (const {hspPath} of record.dependRemoteHsps || [])
        paths.push(isAbsolute(hspPath) ? hspPath : join(outputs,dirname(file),hspPath));
    }
  }
  if (!paths.length) return null;
  const profile = JSON5.parse(await readFile(join(request.project,'build-profile.json5'),'utf8'));
  const bundleName = profile.app.products.find(item => item.name === product).bundleName ||
    JSON5.parse(await readFile(join(request.project,'AppScope','app.json5'),'utf8')).app.bundleName;
  const packages = await Promise.all([...new Set(paths)].sort().map(async file => [relative(request.project,file),await sha256File(file)]));
  // Split only when both the signed package set and launch ability are unambiguous.
  const groups=new Map();
  for (const file of [...new Set(paths)]) {
    const key=file.replace(/[-_](?:un)?signed(?=\.(?:hap|hsp)$)/,'');
    if (!groups.has(key) || /[-_]signed\.(hap|hsp)$/.test(file)) groups.set(key,file);
  }
  const files=[...groups.values()];
  const entries=inspection.modules.filter(item=>item.type==='entry' &&
    (!request.module || item.name===request.module.split('@')[0]));
  let ability;
  if (entries.length===1 && entries[0].descriptor) {
    const module=JSON5.parse(await readFile(join(request.project,entries[0].descriptor),'utf8')).module;
    if (module.abilities?.some(item=>item.name===module.mainElement)) ability=module.mainElement;
  }
  return {bundleName,packageHash:digest(JSON.stringify({module:request.module ?? null,packages})),
    ...(ability && inspection.modules.filter(item=>['entry','feature','shared'].includes(item.type)).length===1 &&
      files.every(file=>/[-_]signed\.(hap|hsp)$/.test(file))
      ? {installPlan:{files,ability}} : {})};
}

function nextEvidenceId(evidence) {
  return `EVID-${String(evidence.length + 1).padStart(3, "0")}`;
}

function check(required, status, summary, evidenceRefs = [], extra = {}) {
  return { required, status, summary, evidenceRefs, ...extra };
}

function validateCliToken(value, label) {
  if (typeof value !== "string" || !value || /[\0\r\n]/.test(value)) throw new Error(`${label} 无效`);
  return value;
}

async function devecoInvocation() {
  if (process.platform !== "win32") return { command: "devecocli", prefix: [] };
  const { stdout } = await execFileAsync("where.exe", ["devecocli.cmd"], { windowsHide: true });
  const wrapper = stdout
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find((item) => item.toLowerCase().endsWith(".cmd"));
  if (!wrapper) throw new Error("无法安全定位 devecocli.cmd");
  const entry = resolve(dirname(wrapper), "node_modules", "@deveco", "deveco-cli", "dist", "cli.js");
  if (!(await exists(entry))) throw new Error(`无法定位 devecocli Node 入口: ${entry}`);
  return { command: process.execPath, prefix: [entry] };
}

const NAVIGATION_ACTIONS = new Set(["launch", "tap", "swipe", "input", "wait", "screenshot", "sampleScreenshots", ...OPTIONAL_ACTIONS]);
const NAVIGATION_LOCATOR_BY = new Set(["text", "id", "type"]);

function validateNavigationSteps(navigation) {
  const invalid = [];
  if (navigation?.schemaVersion !== "1.0") invalid.push("schemaVersion 必须为 1.0");
  if (!Array.isArray(navigation?.steps) || !navigation.steps.length) invalid.push("steps 必须是非空数组");
  else {
    if (navigation.steps.length > 20) invalid.push('每批 steps 不超过 20 步');
    const seen = new Set();
    for (const [index, step] of navigation.steps.entries()) {
      const path = `steps[${index}]`;
      if (!/^[\w-]+$/.test(step?.stepId || '')) invalid.push(`${path}.stepId 只能包含字母、数字、下划线和连字符`);
      else if (seen.has(step.stepId)) invalid.push(`${path}.stepId 重复`);
      else seen.add(step.stepId);
      if (!NAVIGATION_ACTIONS.has(step?.action)) invalid.push(`${path}.action 不支持`);
      if (step?.captureAfter !== undefined && typeof step.captureAfter !== 'boolean') invalid.push(`${path}.captureAfter 必须为布尔值`);
      if (step?.settleMs !== undefined && (!Number.isInteger(step.settleMs) || step.settleMs < 0 || step.settleMs > 5000)) invalid.push(`${path}.settleMs 必须为 0～5000 的整数`);
      if (step?.action === 'sampleScreenshots' && (!Number.isInteger(step.count) || step.count < 1 || step.count > 20 ||
          !Number.isInteger(step.intervalMs) || step.intervalMs < 50 || step.intervalMs > 5000 || (step.count-1)*step.intervalMs > 30000))
        invalid.push(`${path}.连续截图 count 为 1～20，intervalMs 为 50～5000，总间隔不超过 30 秒`);
      if (OPTIONAL_ACTIONS.has(step?.action)) invalid.push(...validateOptionalStep(step).map(message => `${path}: ${message}`));
      if (step?.action === "launch" && (typeof step?.target !== "string" || !step.target.trim()))
        invalid.push(`${path}.launch 必须提供 target`);
      if (step?.action === "tap") {
        const locator = step?.locator;
        const validPosition = Array.isArray(step.position) && step.position.length === 2 && step.position.every(n=>Number.isFinite(n) && n>=0);
        const validLocator = locator && NAVIGATION_LOCATOR_BY.has(locator.by) && typeof locator.value === 'string' && locator.value.trim();
        if (step.position !== undefined ? !validPosition : !validLocator)
          invalid.push(`${path}.tap 必须提供 locator 或截图确认的像素 position:[x,y]`);
      }
      if (step?.action === "swipe") {
        const hasDirection =
          typeof step?.direction === "string" && ["up", "down", "left", "right"].includes(step.direction);
        const hasCoords =
          Array.isArray(step?.from) &&
          step.from.length === 2 &&
          Array.isArray(step?.to) &&
          step.to.length === 2 &&
          [...step.from, ...step.to].every(Number.isFinite);
        if (!hasDirection && !hasCoords)
          invalid.push(`${path}.swipe 必须提供 direction(up|down|left|right) 或 from/to 坐标`);
      }
      if (step?.action === "input") {
        if (typeof step?.value !== "string" || !step.value.length) invalid.push(`${path}.input 必须提供 value`);
        if (
          step?.locator &&
          (!NAVIGATION_LOCATOR_BY.has(step.locator.by) ||
            typeof step.locator.value !== "string" ||
            !step.locator.value.trim())
        )
          invalid.push(`${path}.input 的 locator 无效`);
      }
      if (
        step?.action === "wait" &&
        (!Number.isInteger(step?.timeoutMs) || step.timeoutMs <= 0 || step.timeoutMs > 30000)
      )
        invalid.push(`${path}.wait 必须提供正整数 timeoutMs（不超过 30000）`);
      if (step?.expectPage !== undefined && typeof step.expectPage !== "string")
        invalid.push(`${path}.expectPage 必须是字符串`);
    }
  }
  return invalid;
}

function parseLayoutBounds(bounds) {
  if (typeof bounds === "string") {
    const match = bounds.match(/\[?(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\]?/);
    if (match)
      return {
        cx: Math.round((Number(match[1]) + Number(match[3])) / 2),
        cy: Math.round((Number(match[2]) + Number(match[4])) / 2),
      };
  }
  if (Array.isArray(bounds) && bounds.length === 4 && bounds.every(Number.isFinite)) {
    return { cx: Math.round((bounds[0] + bounds[2]) / 2), cy: Math.round((bounds[1] + bounds[3]) / 2) };
  }
  return null;
}

function findNodeInLayout(root, by, value) {
  let found = null;
  const visit = (node) => {
    if (found || !node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    const attrs = node.attributes ?? node;
    const text = String(attrs.text ?? "");
    const id = String(attrs.id ?? "");
    const type = String(attrs.type ?? "");
    const matched = by === "text" ? text.includes(value) : by === "id" ? id === value : type === value;
    if (matched) {
      const center = parseLayoutBounds(attrs.bounds ?? node.bounds);
      if (center) {
        found = center;
        return;
      }
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(root);
  return found;
}

const CRITERIA_STATUS = new Set(["fresh"]);

function validateCriteriaDocument(criteriaDocument, scenario) {
  const invalid = [];
  if (criteriaDocument?.schemaVersion !== "1.0") invalid.push("schemaVersion 必须为 1.0");
  if (criteriaDocument?.scenarioId !== scenario.id) invalid.push(`scenarioId 必须为 ${scenario.id}`);
  if (criteriaDocument?.strategy !== "fresh") invalid.push("strategy 必须是 fresh");
  if (!Array.isArray(criteriaDocument?.criteria) || !criteriaDocument.criteria.length)
    invalid.push("criteria 必须是非空数组");
  else {
    const ids = new Set();
    for (const [index, criterion] of criteriaDocument.criteria.entries()) {
      const label = `criteria[${index}]`;
      if (typeof criterion?.id !== "string" || !criterion.id.trim()) invalid.push(`${label}.id 必填`);
      else if (ids.has(criterion.id)) invalid.push(`${label}.id 重复`);
      else ids.add(criterion.id);
      if (typeof criterion?.statement !== "string" || !criterion.statement.trim())
        invalid.push(`${label}.statement 必填`);
      if (!CRITERIA_STATUS.has(criterion?.status)) invalid.push(`${label}.status 必须是 fresh`);
      if (typeof criterion?.anchor !== "string" || !criterion.anchor.trim()) invalid.push(`${label}.anchor 必填`);
    }
  }
  const resolutions = new Set(
    (criteriaDocument?.conflictResolutions ?? [])
      .filter((item) => typeof item?.probeId === "string")
      .map((item) => item.probeId),
  );
  for (const probe of scenario.criteriaSpec?.conflictProbes ?? [])
    if (!resolutions.has(probe.id)) invalid.push(`冲突监测点 ${probe.id} 缺少结论`);
  return invalid;
}

async function runDeveco(args, cwd) {
  for (const item of args) validateCliToken(item, "devecocli 参数");
  const invocation = await devecoInvocation();
  return runDeviceCommand(invocation.command,[...invocation.prefix,...args],{
    cwd, timeoutMs:args[0]==='ui' ? 15000 : args[0]==='run' ? 10*60*1000 : args[2]==='install' ? 120000 : 30000,
  });
}

function verificationCommandRunner(options) {
  const cli=options.commandRunner ?? runDeveco;
  return async (args,cwd) => {
    if (args[0]==='ui' && args[1]==='screenshot')
      return captureDeviceScreenshot({device:args[args.indexOf('--device')+1],
        path:args[args.indexOf('--path')+1],cwd,runCli:cli,
        allowHdc:!options.commandRunner || !!options.hdcCommandRunner,
        ...(options.hdcCommandRunner ? {hdcRunner:options.hdcCommandRunner} : {})});
    const result=await cli(args,cwd);
    return {...result,diagnostics:result.diagnostics ?? deviceCommandDiagnostics(result)};
  };
}

async function recordDeviceConnection(request,options,evidenceDirectory,evidence) {
  if (!request.device || (options.commandRunner && !options.deviceConnectionRunner)) return null;
  let result;
  try {
    const executable=await resolveHdc();
    result=await (options.deviceConnectionRunner ?? runDeviceCommand)(executable,
      ['-t',request.device,'shell','echo','HARMONY_DEVICE_READY'],{cwd:request.project,timeoutMs:10000});
  } catch(error) {result={exitCode:1,command:'HDC device connection probe',stderr:error.message};}
  const ok=result.exitCode===0 && result.stdout?.trim()==='HARMONY_DEVICE_READY';
  const id=await appendCommandEvidence(evidence,evidenceDirectory,'device_log','device-connection.log',result,
    ok ? 'HDC设备Shell连接通过；不代表安装、文件回传或UI通道已通过。' : 'HDC设备Shell连接未通过；停止本次后续设备操作。');
  return {ok,evidenceId:id};
}

async function appendCommandEvidence(evidence, evidenceDirectory, type, name, result, summary) {
  if (result.attempts) {
    for (const [index,attempt] of result.attempts.entries())
      await appendCommandEvidence(evidence,evidenceDirectory,type,name.replace(/\.log$/,`-attempt-${index+1}.log`),attempt,'截图通道独立执行记录');
  }
  const content = formatCommandEvidence(result);
  let path = null;
  if (evidenceDirectory) {
    await mkdir(evidenceDirectory, { recursive: true });
    path = join(evidenceDirectory, name);
    await writeFile(path, content, "utf8");
  }
  const item = {
    id: `EVID-${String(evidence.length + 1).padStart(3, "0")}`,
    type,
    path,
    sha256: digest(content),
    capturedAt: result.endedAt || new Date().toISOString(),
    summary,
    command: result.command,
    exitCode: result.exitCode,
    excerpt: content.slice(-2000),
  };
  evidence.push(item);
  return item.id;
}

async function recordLayoutCommand(evidence, directory, name, result, label) {
  let parsed = null, problem = '';
  if (result.exitCode === 0) {
    try { parsed = parseDevecoLayout(result.stdout); }
    catch (error) { problem = error.message; }
  } else problem = '命令退出码 ' + (result.exitCode ?? 'unknown');
  const detail = parsed?.notices.length ? ' CLI 提示：' + parsed.notices.join('；') : problem ? ' 组件树无效：' + problem : '';
  await appendCommandEvidence(evidence,directory,'device_log',name,result,label + detail);
  return parsed;
}

async function appendObservationEvidence(evidence, item, fallbackSummary) {
  let sha256 = item.sha256 ?? null;
  if (!sha256 && item.path && (await exists(item.path))) sha256 = digest(await readFile(item.path));
  if (!sha256) sha256 = digest(item.summary ?? fallbackSummary);
  const evidenceItem = {
    id: `EVID-${String(evidence.length + 1).padStart(3, "0")}`,
    type: item.type,
    path: item.path ?? null,
    sha256,
    capturedAt: item.capturedAt ?? new Date().toISOString(),
    summary: item.summary ?? fallbackSummary,
  };
  evidence.push(evidenceItem);
  return evidenceItem.id;
}

async function runNavigation(request, options, evidenceDirectory, evidence, checks = {install:{status:'not_run'}}) {
  const executeCommand = verificationCommandRunner(options);
  let navigationResult = null;
  if (options.navigate) {
    const invalid = validateNavigationSteps(options.navigate);
    if (invalid.length) throw new Error(`route-steps 无效: ${invalid.join("; ")}`);
    if (!request.device) {
      navigationResult = { status: "skipped", reason: "未选择唯一设备，导航未执行。", executedSteps: [] };
    } else {
      const device = validateCliToken(request.device, "device");
      const executedSteps = [];
      let failure = null;
      const keySupport = new Map();
      const keyRunner = options.systemKeyRunner || ((serial, key) => runSystemKey(serial,key,process.env,undefined,keySupport));
      const pause = ms => new Promise(done => setTimeout(done,ms));
      const capture = async (stepId, index = '') => {
        const path = join(evidenceDirectory, `nav-${stepId}`, `capture${index}.png`);
        await mkdir(dirname(path),{recursive:true});
        const result = await executeCommand(['ui','screenshot','--device',device,'--path',path],request.project);
        await appendCommandEvidence(evidence,evidenceDirectory,'device_log',`nav-${stepId}${index}-screenshot.log`,result,'导航截图采集');
        if (result.exitCode !== 0 || !(await exists(path))) throw new Error('截图采集失败');
        await appendObservationEvidence(evidence,{type:'screenshot',path,capturedAt:result.endedAt},`导航 ${stepId}${index} 截图，需实际读取后判图。`);
      };
      const afterStep = async (step, startedAt) => {
        try {
          if (step.settleMs) await pause(step.settleMs);
          if (step.captureAfter) await capture(step.stepId);
        } catch (error) {failure={stepId:step.stepId,actual:error.message};}
        Object.assign(executedSteps.at(-1),{startedAt,endedAt:new Date().toISOString(),
          ...(failure ? {status:'failed',reason:failure.actual} : {})});
      };
      const appendLayoutEvidence = async (layoutContent, stepId) => {
        const layoutPath = join(evidenceDirectory, `nav-${stepId}-layout.json`);
        await mkdir(dirname(layoutPath), { recursive: true });
        await writeFile(layoutPath, `${layoutContent}\n`, "utf8");
        evidence.push({
          id: nextEvidenceId(evidence),
          type: "component_tree",
          path: layoutPath,
          sha256: digest(`${layoutContent}\n`),
          capturedAt: new Date().toISOString(),
          summary: `导航步骤 ${stepId} 时的组件树。`,
        });
      };
      const currentLayout = async () => {
        const result = await executeCommand(["ui", "layout", "--device", device, "--format", "json"], request.project);
        const parsed=await recordLayoutCommand(evidence,evidenceDirectory,`layout-raw-${randomUUID()}.log`,result,'组件树命令原始输出。');
        return {result,content:parsed?.content || ''};
      };
      for (const step of options.navigate.steps) {
        if (failure) break;
        const startedAt = new Date().toISOString();
        if (OPTIONAL_ACTIONS.has(step.action)) {
          const result = await runOptionalStep(step, {device, project:request.project,
            run:executeCommand, keyRunner,
            record:async (label, result, type) => {
              if (type === 'component_tree') {
                const parsed=await recordLayoutCommand(evidence,evidenceDirectory,`nav-${step.stepId}-${label}.log`,result,`导航 ${step.stepId}：${label} 原始输出`);
                if (parsed) await appendLayoutEvidence(parsed.content, `${step.stepId}-${label}`);
              } else await appendCommandEvidence(evidence,evidenceDirectory,'device_log',
                `nav-${step.stepId}-${label}.log`,result,`导航 ${step.stepId}：${label} 原始输出`);
            }});
          executedSteps.push(result);
          if (result.status !== 'passed') failure = {stepId:step.stepId,expected:step.expectPage,
            actual:result.reason,requiresUserAction:true};
          if (!failure) await afterStep(step,startedAt);
          continue;
        }
        let command = null;
        if (step.action === "launch") {
          if (checks.install.status === "passed" && !checks.install.reusedInstall) {
            executedSteps.push({
              stepId: step.stepId,
              action: step.action,
              status: "passed",
              detail: "本轮已通过 devecocli run 拉起，跳过重复启动。",
            });
            continue;
          }
          const args = checks.install.reusedInstall
            ? ["device","app","start","--device",device,"--bundle",checks.install.bundleName,"--ability",step.target.split("/").at(-1)]
            : ["run", "--skip-build", "--device", device];
          if (request.module && !checks.install.reusedInstall) args.push("--module", validateCliToken(request.module, "module"));
          command = { args, summary: `导航步骤 ${step.stepId}：启动应用。` };
        } else if (step.action === "tap") {
          if (step.position) {
            command={args:['ui','click','--device',device,...step.position.map(String)],summary:`导航 ${step.stepId}：按截图像素坐标点击。`};
          } else if (step.locator.by === "id") {
            command = {
              args: ["ui", "click", "--device", device, "--id", step.locator.value],
              summary: `导航步骤 ${step.stepId}：按 id 点击 ${step.locator.value}。`,
            };
          } else {
            const { result: layoutResult, content } = await currentLayout();
            const tree = (() => {
              try {
                return parseDevecoLayout(content).value;
              } catch {
                return null;
              }
            })();
            const center = tree ? findNodeInLayout(tree, step.locator.by, step.locator.value) : null;
            if (!center) {
              if (content) await appendLayoutEvidence(content, step.stepId);
              failure = {
                stepId: step.stepId,
                expected: `定位 ${step.locator.by}=${step.locator.value}`,
                actual: "组件树中未找到可点击节点或组件树不可解析",
              };
              break;
            }
            command = {
              args: ["ui", "click", "--device", device, String(center.cx), String(center.cy)],
              summary: `导航步骤 ${step.stepId}：按 ${step.locator.by}=${step.locator.value} 中心坐标点击。`,
            };
          }
        } else if (step.action === "swipe") {
          if (step.direction)
            command = {
              args: ["ui", "dircfling", "--device", device, step.direction],
              summary: `导航步骤 ${step.stepId}：向 ${step.direction} 滚动。`,
            };
          else
            command = {
              args: [
                "ui",
                "swipe",
                "--device",
                device,
                String(step.from[0]),
                String(step.from[1]),
                String(step.to[0]),
                String(step.to[1]),
              ],
              summary: `导航步骤 ${step.stepId}：坐标滑动。`,
            };
        } else if (step.action === "input") {
          const args = ["ui", "text", "--device", device, step.value];
          if (step.locator) {
            const { result: layoutResult, content } = await currentLayout();
            const tree = (() => {
              try {
                return parseDevecoLayout(content).value;
              } catch {
                return null;
              }
            })();
            const center = tree ? findNodeInLayout(tree, step.locator.by, step.locator.value) : null;
            if (!center) {
              if (content) await appendLayoutEvidence(content, step.stepId);
              failure = {
                stepId: step.stepId,
                expected: `定位 ${step.locator.by}=${step.locator.value}`,
                actual: "组件树中未找到输入目标节点",
              };
              break;
            }
            args.push(String(center.cx), String(center.cy));
          }
          command = { args, summary: `导航步骤 ${step.stepId}：输入文本。` };
        } else if (['screenshot','sampleScreenshots'].includes(step.action)) {
          try {
            for (let i=0; i<(step.action === 'screenshot' ? 1 : step.count); i++) {
              if (i) await pause(step.intervalMs);
              await capture(step.stepId,`-${i+1}`);
            }
            executedSteps.push({stepId:step.stepId,action:step.action,status:'passed',needsReview:true});
          } catch (error) {
            failure={stepId:step.stepId,actual:error.message};
            executedSteps.push({stepId:step.stepId,action:step.action,status:'failed',reason:error.message});
            break;
          }
        } else if (step.action === "wait") {
          await new Promise((resolveWait) => setTimeout(resolveWait, step.timeoutMs));
          executedSteps.push({
            stepId: step.stepId,
            action: step.action,
            status: "passed",
            detail: `等待 ${step.timeoutMs}ms。`,
          });
        }
        if (command) {
          const result = await executeCommand(command.args, request.project);
          const id = await appendCommandEvidence(
            evidence,
            evidenceDirectory,
            "device_log",
            `nav-${step.stepId}.log`,
            result,
            command.summary,
          );
          if (result.exitCode !== 0) {
            failure = {
              stepId: step.stepId,
              expected: command.summary,
              actual: `命令退出码 ${result.exitCode ?? "unknown"}`,
              evidenceId: id,
            };
            executedSteps.push({ stepId: step.stepId, action: step.action, status: "failed", reason: failure.actual });
            break;
          }
          executedSteps.push({ stepId: step.stepId, action: step.action, status: "passed", evidenceId: id });
        }
        await afterStep(step,startedAt);
        if (step.expectPage !== undefined && !failure) {
          const { result: layoutResult, content } = await currentLayout();
          const matched = layoutResult.exitCode === 0 && content.includes(step.expectPage);
          if (!matched) {
            if (content) await appendLayoutEvidence(content, step.stepId);
            failure = { stepId: step.stepId, expected: step.expectPage, actual: "当前组件树未包含预期页面标识" };
            executedSteps.push({
              stepId: step.stepId,
              action: step.action,
              status: "failed",
              reason: `expectPage=${step.expectPage} 未命中`,
            });
            break;
          }
          await appendLayoutEvidence(content, step.stepId);
          executedSteps[executedSteps.length - 1] = {
            ...executedSteps[executedSteps.length - 1],
            expectPage: step.expectPage,
            expectPageMatched: true,
          };
        }
      }
      navigationResult = {
        status: failure ? "failed" : "passed",
        targetDescription: options.navigate.targetDescription ?? null,
        executedSteps,
        failure,
      };
      evidence.push({
        id: nextEvidenceId(evidence),
        type: "device_log",
        path: null,
        sha256: digest(JSON.stringify(navigationResult)),
        capturedAt: new Date().toISOString(),
        summary: `导航编排：${navigationResult.status}${failure ? `（失败步骤 ${failure.stepId}）` : ""}`,
        details: navigationResult,
      });
    }
  }

  return navigationResult;
}

export async function runDevelopmentVerification(skillRoot, request, options = {}) {
  if (process.env.HARMONY_VERIFICATION_CONTEXT) {
    const prepared = JSON.parse(process.env.HARMONY_VERIFICATION_CONTEXT);
    const needsDevice = options.navigationOnly || options.executeRun || options.captureScreenshot || options.captureLayout ||
      (options.navigate && request.device);
    if (needsDevice) {
      if (prepared.kind === 'build-only' || !request.device || request.device !== prepared.serial || request.deviceType !== prepared.kind)
        throw new Error('设备操作与平台已确认的验证环境不一致，请重新选择设备');
      const devices = await listConnectedDevices();
      if (!devices.candidates.some(item => item.serial === prepared.serial)) throw new Error('已确认设备不在线');
    }
  }
  if (request.deviceType !== undefined && !["emulator", "real-device"].includes(request.deviceType))
    throw new Error("device-type 必须为 emulator 或 real-device");
  const executeCommand = verificationCommandRunner(options);
  const capability = await loadCapability(skillRoot, request.feature ?? "immersive-light");
  const selectedId = request.scenarioId ?? options.criteria?.scenarioId;
  if (request.scenarioId && options.criteria && request.scenarioId !== options.criteria.scenarioId)
    throw new Error("指定场景与本轮判据 scenarioId 不一致");
  const resolution = selectedId
    ? (() => {
        const resolved = resolveScenarios(capability, [], [selectedId]);
        return { ...resolved, selected: resolved.selected[0] };
      })()
    : resolveScenario(capability, request.goal, request.target);
  if (resolution.status !== "resolved") return { report: null, resolution, rendered: null };
  const scenario = resolution.selected;
  // 最终报告及截图统一位于交付根目录的特性子目录。
  const outputDirectory = resolveFeatureOutputDirectory(options.outputDirectory, capability.feature.id);
  const evidenceDirectory = join(outputDirectory, "evidence", randomUUID());
  if (options.navigationOnly && (options.executeBuild || options.executeRun || !request.device ||
      options.navigate?.schemaVersion !== '1.0' || options.navigate.steps?.some(step=>step?.action==='launch')))
    throw new Error('navigation-only 需提供设备和1.0导航计划，不能构建、安装运行或包含launch');

  const evidence = [];
  if (options.navigationOnly) {
    const connection=await recordDeviceConnection(request,options,evidenceDirectory,evidence);
    const navigationResult = connection?.ok===false
      ? {status:'failed',executedSteps:[],failure:{stepId:'device-connection',actual:'设备Shell连接检查未通过；见独立连接日志。'}}
      : await runNavigation(request, options, evidenceDirectory, evidence);
    const batchResultPath=join(evidenceDirectory,'navigation-batch.json');
    await mkdir(evidenceDirectory,{recursive:true});
    await writeFile(batchResultPath,JSON.stringify({navigationResult,evidence},null,2)+'\n');
    return {report:null,resolution,navigationOnly:true,navigationResult,evidence,batchResultPath};
  }

  if (options.baseline && resolve(options.baseline.projectRoot) !== resolve(request.project))
    throw new Error("实施基线不属于目标工程");
  const comparison = options.baseline ? await compareFileBaseline(options.baseline) : null;
  const changes = comparison?.changes ?? [];
  if (options.executeBuild || options.executeRun) {
    if (!options.criteria) {
      throw new Error(
        `场景 ${scenario.id} 缺少本次判据集：先 freeze-snapshot → derive-criteria（materials/validate）产出 criteria.json，经 --criteria 注入；判据权威来源是本次冻结快照，未经现提不得构建或运行。`,
      );
    }
    const invalid = validateCriteriaDocument(options.criteria, scenario);
    if (invalid.length) throw new Error(`criteria 无效: ${invalid.join("; ")}`);
    const gate = await validateImplementation({
      project: request.project,
      criteria: options.criteria,
      implementation: options.implementation,
      baseline: options.baseline,
      comparison,
      frozenDirectory: options.frozenDirectory ?? join(resolveArtifactsRoot(request.project), "frozen"),
      phase: "applied",
    });
    if (!gate.valid) throw new Error(`实施依据门禁未通过（尚未构建或运行）: ${gate.errors.join("; ")}`);
  }
  buildImplementationTrace(options.criteria ?? { criteria: [], snapshots: [] }, options.implementation, [], false);
  const inspection = await inspectDevelopmentProject(request.project, capability, {
    scenario,
    module: request.module,
    component: request.component,
    targetFiles: request.targetFiles ?? [],
    product: request.product,
    buildMode: request.buildMode,
    sdkPath: request.sdk,
  });
  const required = new Set(scenario.requiredChecks);
  const checks = Object.fromEntries(
    ["static", "sdk", "build", "install", "runtime", "visual"].map((level) => [
      level,
      check(required.has(level), "not_run", "未执行。"),
    ]),
  );

  const staticResult = await runStaticScenarioChecks(request.project, scenario, inspection);
  const staticText = JSON.stringify(staticResult);
  evidence.push({
    id: "EVID-001",
    type: "static",
    path: null,
    sha256: digest(staticText),
    capturedAt: new Date().toISOString(),
    summary: `场景静态规则：${staticResult.status}`,
    details: staticResult,
  });
  checks.static = check(
    required.has("static"),
    staticResult.status,
    staticResult.status === "passed" ? "场景静态规则通过。" : "场景静态规则存在失败或待人工确认项。",
    ["EVID-001"],
  );

  const sdkResult = sdkCheckFromInspection(inspection);
  const sdkRefs = [];
  for (const declaration of sdkResult.evidence ?? []) {
    const item = {
      id: `EVID-${String(evidence.length + 1).padStart(3, "0")}`,
      type: "sdk_declaration",
      path: declaration.path,
      sha256: declaration.sha256,
      capturedAt: inspection.inspectedAt,
      summary: "本机 SDK 声明文件",
    };
    evidence.push(item);
    sdkRefs.push(item.id);
  }
  checks.sdk = check(required.has("sdk"), sdkResult.status, sdkResult.message, sdkRefs);

  let buildResult = null;
  const buildInputs = [];
  if (inspection.compatibility.status !== "supported") {
    checks.build = check(
      required.has("build"),
      "blocked",
      `兼容门禁未通过：${inspection.compatibility.reasons.join("；")}`,
    );
  } else if (options.executeBuild) {
    const product = validateCliToken(request.product ?? inspection.product.selected?.name ?? "default", "product");
    const buildMode = validateCliToken(request.buildMode ?? "debug", "build mode");
    const args = ["build", "--product", product, "--build-mode", buildMode];
    if (request.module) args.push("--modules", validateCliToken(request.module, "module"));
    // Preserve the inputs of this attempt before compiling; diagnosis must not cite later edits.
    for (const file of options.baseline.files) {
      const originalPath = resolve(request.project, file.path);
      if (!(await exists(originalPath))) continue;
      const content = await readFile(originalPath);
      const path = join(evidenceDirectory, "build-inputs", "code", file.path);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
      buildInputs.push({ type: "code", originalPath, path, sha256: digest(content) });
    }
    for (const snapshot of options.criteria.snapshots) {
      if (!/^[\w-]+$/.test(snapshot.snapshotId)) throw new Error("快照 id 无效");
      const originalPath = join(
        options.frozenDirectory ?? join(resolveArtifactsRoot(request.project), "frozen"),
        "snapshots",
        `${snapshot.snapshotId}.md`,
      );
      const content = await readFile(originalPath);
      if (digest(content) !== snapshot.contentSha256) throw new Error("构建输入的冻结正文哈希不匹配");
      const path = join(evidenceDirectory, "build-inputs", "official", `${snapshot.snapshotId}.md`);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
      buildInputs.push({
        type: "official_source",
        snapshotId: snapshot.snapshotId,
        officialUrl: snapshot.officialUrl,
        originalPath,
        path,
        sha256: digest(content),
      });
    }
    // 构建复用（fast-execution.md）：相同工程输入与工具链指纹时复用本轮已成功构建；各场景仍分别验证与出报告。
    const frozenRoot = options.frozenDirectory ?? join(resolveArtifactsRoot(request.project), "frozen");
    const identity = toolchainIdentity({
      signing: await signingIdentity(undefined, request.project) || await projectSigningIdentity(request.project),
      product,
      buildMode,
      module: request.module ?? null,
      sdk: inspection.sdk,
      modules: inspection.modules,
      frozenDirectory: frozenRoot,
    });
    const stateFile = join(outputDirectory, "build-state.json");
    let fingerprint = null;
    try {
      if (identity) fingerprint = await buildFingerprint(resolve(request.project), identity);
    } catch {
      fingerprint = null;
    }
    let reused = null;
    if (fingerprint) {
      const previous = await readBuildState(stateFile);
      // verify 阶段不改代码：工程出现任何文件差异都是非运行时变化，decideBuild 将要求重建。
      if (!decideBuild(fingerprint, previous, true).rebuild) {
        const logPath = resolve(previous.logPath);
        if (withinDirectory(outputDirectory, logPath) && (await exists(logPath))) {
          const content = await readFile(logPath, "utf8");
          const logSha256 = digest(content);
          if (previous.logSha256 === logSha256) reused = { ...previous, logPath, logSha256, content };
        }
      }
    }
    if (reused) {
      buildResult = {
        exitCode: 0,
        reusedBuild: true,
        command: reused.command,
        startedAt: reused.builtAt,
        endedAt: reused.builtAt,
        stdout: "",
        stderr: "",
      };
      evidence.push({
        id: nextEvidenceId(evidence),
        type: "build_log",
        path: reused.logPath,
        sha256: reused.logSha256,
        capturedAt: reused.builtAt,
        summary: "复用本轮相同工程、构建输入与工具链指纹的成功构建，未重复编译。",
        command: reused.command,
        exitCode: 0,
        excerpt: String(reused.content).slice(-2000),
      });
      checks.build = check(
        required.has("build"),
        "passed",
        "复用本轮相同指纹的成功构建；本场景仍独立完成运行与效果验证。",
        [evidence[evidence.length - 1].id],
        {
          command: reused.command,
          exitCode: 0,
          repairAttempts: options.repairAttempts ?? 0,
          reusedFrom: reused.logPath,
          buildFingerprint: reused.fingerprint,
        },
      );
    } else {
      buildResult = options.commandRunner
        ? await executeCommand(args, request.project)
        : await runHvigorBuild(request.project, {
            product,
            buildMode,
            module: request.module,
            modules: inspection.modules,
            sdkPath: inspection.sdk.path,
          });
      const id = await appendCommandEvidence(
        evidence,
        evidenceDirectory,
        "build_log",
        "build.log",
        buildResult,
        buildResult.exitCode === 0
          ? "构建成功"
          : `构建失败${buildResult.failedStage ? `（${buildResult.failedStage}）` : ""}`,
      );
      checks.build = check(
        required.has("build"),
        buildResult.exitCode === 0 ? "passed" : "failed",
        buildResult.exitCode === 0
          ? "真实 debug 构建通过。"
          : `构建失败，退出码 ${buildResult.exitCode ?? "unknown"}。`,
        [id],
        { command: buildResult.command, exitCode: buildResult.exitCode, repairAttempts: options.repairAttempts ?? 0 },
      );
      // 仅成功构建登记本轮指纹；失败、输入未知或符号链接异常均不登记，后续场景照常重建。
      const afterBuild = await compareFileBaseline(options.baseline);
      if (JSON.stringify(afterBuild.changes.map(item => item.afterSha256)) !== JSON.stringify(changes.map(item => item.afterSha256)))
        throw new Error('构建期间工程源码发生变化，请重新完成实施校验；本轮构建不登记复用');
      if (buildResult.exitCode === 0 && fingerprint) {
        const logItem = evidence[evidence.length - 1];
        await writeBuildState(stateFile, {fingerprint, toolchain:identity, product, buildMode,
          module:request.module ?? null, command:buildResult.command, logPath:logItem.path, logSha256:logItem.sha256});
      }
    }
  } else {
    checks.build = check(required.has("build"), "not_run", "尚未执行构建。");
  }

  const buildFailed = checks.build.status === "failed";
  const connection=!buildFailed && (options.executeRun || options.captureScreenshot || options.captureLayout || options.navigate)
    ? await recordDeviceConnection(request,options,evidenceDirectory,evidence) : null;
  const connectionFailed=connection?.ok===false;
  let runResult = null;
  const deploymentEvidence=[];
  const observations = options.observations ?? {};
  if (options.executeRun && checks.build.status === "passed" && request.device && !connectionFailed) {
    const args = ["run", "--skip-build", "--device", validateCliToken(request.device, "device")];
    if (request.module) args.push("--module", validateCliToken(request.module, "module"));
    args.push("--product", validateCliToken(request.product ?? inspection.product.selected.name, "product"));
    if (request.buildMode) args.push("--build-mode", validateCliToken(request.buildMode, "build mode"));
    const artifact = await installationPackage(request,inspection);
    const installState = join(outputDirectory,'installation-state.json');
    const installs = artifact && await exists(installState) ? JSON.parse(await readFile(installState,'utf8')) : [];
    const previous = installs.find(item => item.device === request.device && item.bundleName === artifact.bundleName);
    const installedPackage = async () => {
      const info = await executeCommand(['device','app','info',artifact.bundleName,'--device',request.device,'--format','json'],request.project);
      let value = null;
      if (info.exitCode === 0) {
        try { value = parseDevecoJson(info.stdout).value; }
        catch {
          // An unrecognised CLI suffix must not turn a successful installation
          // into a failed verification or establish an unverified cache entry.
          await appendCommandEvidence(evidence, evidenceDirectory, 'device_log', 'device-app-info-unparsed.log', info,
            '设备应用信息无法解析，本次不复用安装记录；原始输出供排查。');
        }
      }
      const stamp = value?.updateTime == null ? null : JSON.stringify([value.name,value.versionCode,value.installTime,value.updateTime]);
      return {info,stamp};
    };
    const current = previous && previous.packageHash === artifact.packageHash ? await installedPackage() : null;
    const reusedInstall = !!current?.stamp && current.stamp === previous.deviceStamp;
    if (reusedInstall) runResult = {...current.info,reusedInstall:true};
    else {
      if (artifact?.installPlan) {
        runResult=await installAndLaunch({device:request.device,files:artifact.installPlan.files,
          bundleName:artifact.bundleName,ability:artifact.installPlan.ability,cwd:request.project,run:executeCommand,
          record:async(stage,result)=>{
            const id=await appendCommandEvidence(evidence,evidenceDirectory,'device_log',`device-${stage}.log`,result,
              stage==='install' ? '独立安装步骤' : '独立启动步骤');
            deploymentEvidence.push(id);
          }});
      } else runResult = await executeCommand(args, request.project);
      if (runResult.exitCode === 0 && artifact) {
        const installed = await installedPackage();
        if (installed.stamp) await writeFile(installState,JSON.stringify([
          ...installs.filter(item => item.device !== request.device || item.bundleName !== artifact.bundleName),
          {...artifact,device:request.device,deviceStamp:installed.stamp,installedAt:runResult.endedAt}
        ],null,2)+'\n');
      }
    }
    const id = await appendCommandEvidence(
      evidence,
      evidenceDirectory,
      "device_log",
      reusedInstall ? "install-reused.log" : artifact?.installPlan ? "device-deployment.log" : "device-run.log",
      runResult,
      reusedInstall ? "同包同设备安装记录及更新时间一致，保留当前界面。" : runResult.exitCode === 0 ? "设备部署命令完成；启动及效果以独立证据为准。" : `设备部署失败，最后阶段：${runResult.diagnostics?.lastStage || 'command'}`,
    );
    checks.install = check(
      required.has("install"),
      runResult.exitCode === 0 || runResult.installExitCode===0 ? "passed" : "failed",
      reusedInstall ? "复用设备上已确认的相同安装包，未重复安装或拉起。" : runResult.exitCode === 0 ? "安装流程完成，启动情况见命令记录。" : runResult.installExitCode===0 ? "安装通过，启动失败；详见独立启动记录。" : `安装或拉起${runResult.timedOut ? '超时' : '失败'}；最后可确认阶段：${runResult.diagnostics?.lastStage || 'command'}。信任提示为普通警告。`,
      [...deploymentEvidence,id],
      { command: runResult.command, exitCode: runResult.exitCode, timedOut:runResult.timedOut===true, diagnostics:runResult.diagnostics, reusedInstall, bundleName:artifact?.bundleName },
    );
    if (runResult.exitCode === 0)
      checks.runtime = check(required.has("runtime"), "inconclusive", reusedInstall ? "复用已有安装，仍需本场景运行观察。" : runResult.diagnostics?.lastStage==='launch'
        ? "应用启动命令通过，但尚无可区分规范预期的运行观察。" : "部署命令通过，尚缺独立启动与本场景运行观察证据。", [
        id,
      ]);
    else checks.runtime = check(required.has("runtime"), runResult.installExitCode===0 ? "failed" : "not_run",
      runResult.installExitCode===0 ? "安装通过，但独立启动步骤失败，未进入运行观察。" : "安装/拉起失败，未进入运行观察。",[id]);
  } else {
    const reason = !options.executeRun
      ? "未请求运行验证。"
      : connectionFailed ? "设备Shell连接检查未通过；未执行安装或启动。"
      : !request.device
        ? "未选择唯一设备；不自动创建或下载模拟器。"
        : "构建未通过，未运行。";
    checks.install = check(required.has("install"), "not_run", reason);
    checks.runtime = check(required.has("runtime"), "not_run", reason);
  }

  const navigationResult = options.navigate && !buildFailed && !connectionFailed
    ? await runNavigation(request, options, evidenceDirectory, evidence, checks) : null;


  const navigationFailed = navigationResult?.status === "failed";
  if (options.captureScreenshot && request.device && !navigationFailed && !buildFailed && !connectionFailed) {
    const screenshotPath = join(evidenceDirectory, "device-visual.png");
    await mkdir(dirname(screenshotPath), { recursive: true });
    const shotResult = await executeCommand(
      ["ui", "screenshot", "--device", validateCliToken(request.device, "device"), "--path", screenshotPath],
      request.project,
    );
    if (shotResult.exitCode === 0 && (await exists(screenshotPath))) {
      evidence.push({
        id: nextEvidenceId(evidence),
        type: "screenshot",
        path: screenshotPath,
        sha256: await sha256File(screenshotPath),
        capturedAt: shotResult.endedAt,
        summary: `设备屏幕截图（${shotResult.transport || 'devecocli'}）。`,
      });
    } else {
      await appendCommandEvidence(
        evidence,
        evidenceDirectory,
        "device_log",
        "screenshot-failed.log",
        shotResult,
        "截图采集失败。",
      );
    }
  }

  if (options.captureLayout && request.device && !navigationFailed && !buildFailed && !connectionFailed) {
    const layoutResult = await executeCommand(
      [
        "ui",
        "layout",
        "--device",
        validateCliToken(request.device, "device"),
        "--format",
        "json",
        "--mode",
        "full",
        "--depth",
        "0",
      ],
      request.project,
    );
    const parsedLayout = await recordLayoutCommand(evidence,evidenceDirectory,'device-layout-raw.log',layoutResult,'完整组件树命令原始输出。');
    if (parsedLayout) {
      const layoutContent = parsedLayout.content;
      const layoutPath = join(evidenceDirectory, "device-layout.json");
      await mkdir(dirname(layoutPath), { recursive: true });
      await writeFile(layoutPath, `${layoutContent}\n`, "utf8");
      evidence.push({
        id: nextEvidenceId(evidence),
        type: "component_tree",
        path: layoutPath,
        sha256: digest(`${layoutContent}\n`),
        capturedAt: layoutResult.endedAt,
        summary: "完整组件树（devecocli ui layout --mode full）。",
      });
    }
  }

  for (const level of ["runtime", "visual"]) {
    if (buildFailed) continue;
    const observation = observations[level];
    if (!observation) continue;
    const refs = [];
    for (const item of observation.evidence ?? [])
      refs.push(await appendObservationEvidence(evidence, item, `${level} 观察证据`));
    checks[level] = check(required.has(level), observation.status, observation.summary, refs);
  }

  if (options.judgment && !buildFailed) {
    const judgment = options.judgment;
    const invalid = [];
    if (judgment.schemaVersion !== "1.0") invalid.push("schemaVersion 必须为 1.0");
    if (judgment.scenarioId !== scenario.id) invalid.push(`scenarioId 必须为 ${scenario.id}`);
    const visual = judgment.visual ?? {};
    if (!["passed", "failed", "inconclusive"].includes(visual.status))
      invalid.push("visual.status 必须是 passed、failed 或 inconclusive");
    if (typeof visual.basis !== "string" || !visual.basis.trim()) invalid.push("visual.basis 必须是非空字符串");
    if (!Array.isArray(visual.evidence) || !visual.evidence.length) invalid.push("visual.evidence 必须是非空数组");
    else
      for (const [index, item] of visual.evidence.entries()) {
        if (!["screenshot", "component_tree"].includes(item?.type))
          invalid.push(`visual.evidence[${index}].type 必须是 screenshot 或 component_tree`);
        else if (typeof item?.path !== "string" || !isAbsolute(item.path) || !(await exists(item.path)))
          invalid.push(`visual.evidence[${index}].path 必须是存在的绝对路径`);
      }
    const scenarioCriteriaIds = new Set((options.criteria?.criteria ?? []).map((criterion) => criterion.id));
    if (!Array.isArray(judgment.matchedCriteriaRefs)) invalid.push("matchedCriteriaRefs 必须是数组");
    else
      for (const id of judgment.matchedCriteriaRefs)
        if (!scenarioCriteriaIds.has(id)) invalid.push(`matchedCriteriaRefs 引用了场景判据集之外的 ${id}`);
    if (judgment.runtime !== undefined && judgment.runtime !== null) {
      if (!["passed", "failed", "inconclusive"].includes(judgment.runtime?.status))
        invalid.push("runtime.status 必须是 passed、failed 或 inconclusive");
      if (typeof judgment.runtime?.summary !== "string" || !judgment.runtime.summary.trim())
        invalid.push("runtime.summary 必须是非空字符串");
    }
    if (invalid.length) throw new Error(`visual-judgment 无效: ${invalid.join("; ")}`);

    const refs = [];
    for (const item of visual.evidence) {
      const sha256 = await sha256File(item.path);
      const existing = evidence.find(
        (candidate) => candidate.path === item.path && candidate.sha256 === sha256 && candidate.type === item.type,
      );
      if (existing) refs.push(existing.id);
      else {
        const id = nextEvidenceId(evidence);
        evidence.push({
          id,
          type: item.type,
          path: item.path,
          sha256,
          capturedAt: new Date().toISOString(),
          summary: `判图引用的${item.type === "screenshot" ? "截图" : "组件树"}。`,
        });
        refs.push(id);
      }
    }
    const judgmentContent = JSON.stringify(judgment);
    const judgmentId = nextEvidenceId(evidence);
    evidence.push({
      id: judgmentId,
      type: "visual_judgment",
      path: null,
      sha256: digest(judgmentContent),
      capturedAt: new Date().toISOString(),
      summary: visual.basis,
      details: judgment,
    });
    checks.visual = check(required.has("visual"), visual.status, `模型判图：${visual.basis}`, [
      ...new Set([judgmentId, ...refs]),
    ]);
    if (judgment.runtime)
      checks.runtime = check(required.has("runtime"), judgment.runtime.status, judgment.runtime.summary, refs);
  } else if (!observations.visual) {
    const summary = navigationFailed
      ? `导航失败（步骤 ${navigationResult.failure?.stepId}），未到达目标页面，不能采集有效视觉证据。`
      : "没有截图、录屏、模型判定或用户明确观察，不能判定视觉成功。";
    checks.visual = check(required.has("visual"), "not_run", summary);
  }

  if (buildFailed)
    for (const level of ["install", "runtime", "visual"])
      checks[level] = check(required.has(level), "not_run", "本轮构建失败，未执行设备操作或采用观察结论。");
  const requiresUserAction = navigationResult?.failure?.requiresUserAction === true;
  if (requiresUserAction)
    for (const level of ['runtime', 'visual'])
      checks[level] = check(required.has(level), 'blocked',
        `导航未完成，需检查现场：${navigationResult.failure.actual}`);
  const criteriaDocument = options.criteria ?? { criteria: [], snapshots: [], strategy: "fresh", frozenAt: null };
  const trace = buildImplementationTrace(criteriaDocument, options.implementation, changes, Boolean(options.baseline));
  const criteriaIds = criteriaDocument.criteria.map((criterion) => criterion.id);
  const conflictGroups = new Set(
    criteriaDocument.criteria
      .filter((criterion) => criterion.conflictGroup)
      .map((criterion) => criterion.conflictGroup),
  );
  const conflictingCriteriaRefs = criteriaDocument.criteria
    .filter((criterion) => criterion.conflictGroup && conflictGroups.has(criterion.conflictGroup))
    .map((criterion) => criterion.id);
  const report = {
    verificationVersion: "1.0",
    mode: "code-development-validation",
    input: {
      feature: capability.feature.id,
      project: resolve(request.project),
      goal: request.goal,
      module: request.module ?? null,
      component: request.component ?? null,
      targetFiles: request.targetFiles ?? [],
      product: request.product ?? inspection.product.selected?.name ?? null,
      buildMode: request.buildMode ?? "debug",
      device: request.device ?? null,
      deviceType: request.deviceType ?? null,
      signingFingerprint: (await signingIdentity(undefined, request.project))?.fingerprint || null,
      buildEnvironment: {studio: process.env.DEVECO_CLI_STUDIO_PATH || null, sdk: process.env.DEVECO_SDK_HOME || null},
      navigation: request.navigationPath ?? null,
    },
    capabilityPackage: {
      featureId: capability.feature.id,
      packageVersion: capability.feature.packageVersion ?? null,
      scenarioId: scenario.id,
      route: scenario.route,
      criteriaStrategy: criteriaDocument.strategy,
      frozenAt: criteriaDocument.frozenAt ?? null,
      requiredChecks: scenario.requiredChecks,
      criteriaRefs: criteriaIds,
      conflictingCriteriaRefs,
    },
    projectBaseline: inspection,
    changes,
    ...trace,
    ...(buildResult ? { buildInputs } : {}),
    ...(buildFailed
      ? {
          buildDiagnosis: {
            category: "unknown",
            summary: "构建失败，原因待确认；先对照官网、代码及环境，只读排查。",
            decision: "investigate_only",
            buildLog: (() => {
              const item = evidence.find((e) => e.type === "build_log");
              return { path: item.path, sha256: item.sha256 };
            })(),
            evidence: [],
          },
        }
      : {}),
    compatibility: inspection.compatibility,
    checks,
    evidence,
    pendingVerifications: [],
    verdict: {
      status: "blocked",
      summary: "待计算。",
      matchedCriteriaRefs: buildFailed ? [] : (options.judgment?.matchedCriteriaRefs ?? []),
    },
  };
  for (const level of scenario.requiredChecks) {
    if (["not_run", "blocked", "inconclusive"].includes(checks[level].status))
      report.pendingVerifications.push({
        id: `PENDING-${String(report.pendingVerifications.length + 1).padStart(3, "0")}`,
        level,
        reason: checks[level].summary,
        required: true,
      });
  }
  report.verdict.status = deriveDevelopmentVerdict(report);
  report.verdict.summary = {
    passed: "所有必需验证层均有通过证据。",
    passed_with_spec_conflict: "实现与运行验证成功，但实际行为只匹配冲突规范中的一个预期。",
    build_passed_runtime_pending: "静态、SDK 和构建已通过，仍缺少必需设备运行或视觉证据。",
    inconclusive: "已执行的证据不足以区分规范预期或确认必需层。",
    failed: "至少一个已执行的必需验证层失败，或结果不匹配任何规范预期。",
    blocked: "工程、SDK、授权或核心执行前提未满足。",
  }[report.verdict.status];
  const rendered = await renderDevelopmentReport(report, outputDirectory);
  return { report, resolution, rendered, buildResult, runResult, navigationResult, requiresUserAction };
}

function parseArgs(argv) {
  const flags = new Set(["execute-build", "execute-run", "capture-screenshot", "capture-layout", "navigation-only"]);
  const valued = new Set([
    "project",
    "feature",
    "scenario",
    "goal",
    "target",
    "component",
    "module",
    "target-files",
    "product",
    "build-mode",
    "device",
    "device-type",
    "sdk",
    "baseline",
    "implementation",
    "observations",
    "judgment",
    "navigate",
    "criteria",
    "frozen",
    "output",
    "repair-attempts",
    "skill-root",
  ]);
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) throw new Error(`未知参数: ${token}`);
    const key = token.slice(2);
    if (flags.has(key)) {
      result[key] = true;
      continue;
    }
    if (!valued.has(key)) throw new Error(`未知参数: ${token}`);
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`${token} 缺少值`);
    result[key] = value;
    index += 1;
  }
  return result;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.project || !args.goal)
    throw new Error(
      "用法: node verify-development.mjs --project <绝对路径> --goal <开发目标> " +
        "[--criteria <criteria.json>] [--execute-build] [--execute-run --device <设备>] " +
        "[--navigate <route-steps.json>] [--capture-screenshot] [--capture-layout] " +
        "[--implementation <实施记录>] [--judgment <visual-judgment.json>] [--output <目录>]" +
        "（汇总报告与 evidence 写入 <交付目录>/<特性ID>/，交付目录默认当前工作目录）",
    );
  if (!isAbsolute(args.project)) throw new Error("project 必须是绝对路径");
  const repairAttempts = Number(args["repair-attempts"] ?? 0);
  if (!Number.isInteger(repairAttempts) || repairAttempts < 0 || repairAttempts > 2)
    throw new Error("repair-attempts 必须是 0 到 2");
  const scriptRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const baseline = args.baseline ? JSON.parse(await readFile(args.baseline, "utf8")) : null;
  const implementation = args.implementation ? JSON.parse(await readFile(args.implementation, "utf8")) : null;
  const observations = args.observations ? JSON.parse(await readFile(args.observations, "utf8")) : null;
  const judgment = args.judgment ? JSON.parse(await readFile(args.judgment, "utf8")) : null;
  const navigate = args.navigate ? JSON.parse(await readFile(args.navigate, "utf8")) : null;
  const criteria = args.criteria ? JSON.parse(await readFile(args.criteria, "utf8")) : null;
  const result = await runDevelopmentVerification(
    args["skill-root"] ?? scriptRoot,
    {
      feature: args.feature,
      scenarioId: args.scenario,
      project: args.project,
      goal: args.goal,
      target: args.component ?? args.target,
      component: args.component ?? args.target,
      module: args.module,
      targetFiles: args["target-files"] ? args["target-files"].split(";").filter(Boolean) : [],
      product: args.product,
      buildMode: args["build-mode"],
      device: args.device,
      deviceType: args["device-type"],
      sdk: args.sdk,
      navigationPath: args.navigate ?? null,
      criteriaPath: args.criteria ?? null,
    },
    {
      navigationOnly:Boolean(args["navigation-only"]),
      executeBuild: Boolean(args["execute-build"]),
      frozenDirectory: args.frozen,
      executeRun: Boolean(args["execute-run"]),
      navigate,
      judgment,
      criteria,
      captureScreenshot: Boolean(args["capture-screenshot"]),
      captureLayout: Boolean(args["capture-layout"]),
      outputDirectory: args.output,
      baseline,
      implementation,
      observations,
      repairAttempts,
    },
  );
  if (result.navigationOnly) {
    process.stdout.write(JSON.stringify({mode:'device-navigation',status:result.navigationResult.status==='passed'?'captured':'needs_review',
      batchResultPath:result.batchResultPath,navigationResult:result.navigationResult,evidence:result.evidence,
      note:'本结果仅记录操作与取证，不代表场景验证通过；请读取证据后形成判图结论。'},null,2)+'\n');
    if(result.navigationResult.status!=='passed')process.exitCode=3;
    return;
  }
  process.stdout.write(
    `${JSON.stringify(result.report ? { verdict: result.report.verdict, rendered: result.rendered,
      ...(result.requiresUserAction ? {status:'waiting',requiresUserAction:true,
        question:result.navigationResult.failure.actual} : {}) } : { resolution: result.resolution }, null, 2)}\n`,
  );
  if (!result.report || ["failed", "blocked", "inconclusive"].includes(result.report.verdict.status))
    process.exitCode = 3;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    process.stderr.write(
      `${JSON.stringify({ status: "error", error: error instanceof Error ? error.message : String(error) }, null, 2)}\n`,
    );
    process.exitCode = 2;
  });
}
