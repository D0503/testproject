import {readFile, writeFile, mkdir, unlink, realpath} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID, createHash} from 'node:crypto';
import JSON5 from 'json5';
import {runHvigorBuild, resolveBuildTools, executeBuildStage} from '../engine/scripts/lib/hvigor-build.mjs';
import {devecoEnvironment} from './deveco-environment.mjs';
import {loadCapability, resolveScenarios} from '../engine/scripts/lib/capability-tools.mjs';
import {inspectDevelopmentProject} from '../engine/scripts/lib/development-project.mjs';
import {projectSigningIdentity} from '../engine/scripts/lib/signing-build.mjs';
import {buildFingerprint, toolchainIdentity, writeBuildState} from '../engine/scripts/variant-build-decision.mjs';
import {resolveFeatureOutputDirectory} from '../engine/scripts/lib/report-output.mjs';

export function isImplementationCompileError(result) {
  const projectSchemaError = /(?:module|app|build-profile)\.json5/.test(result.stdout) &&
    /(?:Schema|schema|allowedValues|missingProperty|must have required property|must be equal to one of the allowed values)/.test(result.stdout);
  return result.failedStage === 'hvigor build' && result.exitCode !== null && result.exitCode !== 0 &&
    (projectSchemaError || /ArkTS.*(?:Compiler|Error)|arkts-[\w-]+|ERROR\s*:\s*\d+.*(?:Compile|Compilation)|File:\s*.*\.(?:ets|ts):/i.test(result.stdout));
}

export async function compileImplementation({project, workspace, settings = {}, runScript, compilationId, ...buildContext}) {
  const directory = path.join(workspace, 'stages', 'implement', 'compile', compilationId || '');
  await mkdir(directory, {recursive:true});
  const request = path.join(directory, 'request.json');
  const report = path.join(directory, 'result.json');
  await writeFile(request, JSON.stringify({...buildContext, project, directory}), {mode:0o600});
  const script = fileURLToPath(new URL('./implementation-build.mjs', import.meta.url));
  await unlink(report).catch(error => {if(error.code !== 'ENOENT') throw error;});
  if (runScript) await runScript(script, [request], {platform:true});
  else {
    const result = await executeBuildStage({command:process.execPath,args:[script,request]}, workspace, devecoEnvironment(settings), 1900000);
    if (result.exitCode !== 0) throw new Error('实施编译检查无法启动：' + result.stderr);
  }
  const result = JSON.parse(await readFile(report, 'utf8'));
  if (result.exitCode !== 0) {
    const repairable = isImplementationCompileError(result);
    const instruction = repairable ? '仅修复授权工程并同步 applied 实施记录，保留原始基线和冻结判据。' : '请先处理日志中的构建环境、依赖或配置故障；实施阶段保持未完成。';
    const error = new Error(`实施真实编译未通过，不能进入设备验证。日志：${path.join(directory,'build.log')}\n${result.stdout.slice(-12000)}\n${instruction}`);
    error.implementationCompile = repairable;
    error.codeCategory = 'contract';
    throw error;
  }
  return {report:await realpath(report), log:await realpath(path.join(directory,'build.log'))};
}

export async function runImplementationBuild({project,directory,engineRoot,feature,scenarioId,frozenDirectory,outputDirectory}, {build = runHvigorBuild, tools} = {}) {
  const profile = JSON5.parse(await readFile(path.join(project,'build-profile.json5'),'utf8'));
  const product = profile.app?.products?.[0]?.name;
  const buildMode = profile.app?.buildModeSet?.some(item => item.name === 'debug') ? 'debug' : profile.app?.buildModeSet?.[0]?.name || 'debug';
  tools ||= await resolveBuildTools(process.env.DEVECO_SDK_HOME || '');
  let identity = null;
  let modules;
  if (feature && frozenDirectory && outputDirectory) {
    const capability = await loadCapability(engineRoot,feature);
    const scenario = resolveScenarios(capability,[],[scenarioId]).selected[0];
    const inspection = await inspectDevelopmentProject(project,capability,{scenario,sdkPath:tools.env.DEVECO_SDK_HOME});
    modules = inspection.modules;
    try {identity = toolchainIdentity({product,buildMode,sdk:inspection.sdk,modules,frozenDirectory,
      signing:await projectSigningIdentity(project)});} catch { /* Unknown inputs require verification to rebuild. */ }
  }
  const result = await build(project, {product,buildMode,modules,sdkPath:tools.env.DEVECO_SDK_HOME}, {tools});
  for (const signing of profile.app?.signingConfigs || []) {
    for (const [key,value] of Object.entries(signing.material || {})) {
      if (/password/i.test(key) && typeof value === 'string' && value) result.stdout = result.stdout.replaceAll(value, '[REDACTED]');
    }
  }
  await writeFile(path.join(directory,'build.log'), result.stdout, {mode:0o600});
  await writeFile(path.join(directory,'result.json'), JSON.stringify({...result,project,product,buildMode},null,2), {mode:0o600});
  if (result.exitCode === 0 && identity) {
    const output = resolveFeatureOutputDirectory(outputDirectory,feature);
    const logPath = path.join(output,'evidence',`implementation-build-${randomUUID()}.log`);
    let fingerprint;
    try {fingerprint = await buildFingerprint(project,identity);} catch { /* No reuse for unknown inputs. */ }
    if (fingerprint) {
      await mkdir(path.dirname(logPath),{recursive:true});
      await writeFile(logPath,result.stdout,{mode:0o600});
      await writeBuildState(path.join(output,'build-state.json'),{fingerprint,toolchain:identity,product,buildMode,module:null,
        command:result.command,logPath,logSha256:createHash('sha256').update(result.stdout).digest('hex')});
    }
  }
  return result;
}

// Run in a managed child process so cancellation/timeout follows the stage runner.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Unsigned projects can assemble; device signing confirmation remains in verify.
  delete process.env.HARMONY_SIGNING_MANIFEST;
  delete process.env.HARMONY_SIGNING_MANIFESTS;
  const request = JSON.parse(await readFile(process.argv[2], 'utf8'));
  const result = await runImplementationBuild(request);
  console.log(JSON.stringify({exitCode:result.exitCode,failedStage:result.failedStage,report:path.join(request.directory,'result.json')}));
}
