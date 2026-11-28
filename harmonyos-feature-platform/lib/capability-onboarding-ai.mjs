import { createHash } from 'node:crypto';
import { fileReadingInstructions } from './file-reading-instructions.mjs';
import { executionError } from './errors.mjs';
import { mkdir, writeFile, readFile, rm, lstat, realpath, rename } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
import { resolveOpenCodeExecutable, parseOpenCodeEvent } from './backends/opencode.mjs';
import { createProcessRunner } from './process-runner.mjs';

// OpenCode read limits long individual lines as well as total output. A compact
// JSON string can hide later documents even when the file itself is small.
export function serializeOnboardingContext(context) {
  const chunks = text => {
    const result = []; let part = '', encodedLength = 0;
    for (const character of text) {
      const length = JSON.stringify(character).length - 2;
      if (encodedLength + length > 1000 && part) { result.push(part); part = ''; encodedLength = 0; }
      part += character; encodedLength += length;
    }
    if (part) result.push(part);
    return result;
  };
  return JSON.stringify({ inputManifest: {
    phase: context.phase || null,
    documentPartIds: (context.documents || []).map(d => d.id),
    candidateIds: (context.candidates || []).map(d => d.id),
    textEncoding: 'Objects with $textChunks represent one original string. Read all chunks in order and concatenate without separators. Continue paginated reads until end of file; never infer coverage from a truncated read.',
  }, ...context }, (_key, value) => typeof value === 'string' && JSON.stringify(value).length > 1200 ? { $textChunks: chunks(value) } : value, 2);
}

export async function onboardingPermissions(directory) {
  const canonical = await realpath(directory);
  let worktree = canonical;
  try {
    const { stdout } = await exec('git', ['rev-parse', '--show-toplevel'], { cwd: canonical, timeout: 5000, maxBuffer: 65536 });
    worktree = await realpath(stdout.trim());
  } catch (error) {
    // OpenCode uses the invocation directory as worktree outside Git repositories.
    if (error.code !== 128 && error.code !== 'ENOENT') throw error;
  }
  const aliases = name => [...new Set([
    path.join(directory, name), path.join(canonical, name),
    path.relative(worktree, path.join(canonical, name)).split(path.sep).join('/'),
  ])];
  const read = { '*': 'deny' }, edit = { '*': 'deny' };
  for (const file of ['context.json', 'result.json']) for (const alias of aliases(file)) read[alias] = 'allow';
  for (const alias of aliases('result.json')) edit[alias] = 'allow';
  return { '*': 'deny', read, edit,
    external_directory: { '*': 'deny', [canonical]: 'allow', [canonical + '/**']: 'allow' } };
}

export async function generateCapability({ directory, model, context, signal, log, resolveExecutable = resolveOpenCodeExecutable, onRecovery = async () => {}, validateResult = value => { if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('AI输出必须为JSON对象'); } }) {
  await mkdir(directory, { recursive: true });
  const input = path.join(directory, 'context.json'), output = path.join(directory, 'result.json');
  await writeFile(input, serializeOnboardingContext(context), { mode: 0o600 });
  const prompt = await readFile(new URL('../agent-onboarding/prompt.md', import.meta.url), 'utf8') + '\n\n' + fileReadingInstructions;
  const permission = await onboardingPermissions(directory);
  const config = { autoupdate: false, share: 'disabled', snapshot: false, model, permission,
    agent: { 'harmony-onboard': { mode: 'primary', prompt, model, permission } } };
  const configFile = path.join(directory, 'opencode.json');
  await writeFile(configFile, JSON.stringify(config), { mode: 0o600 });
  const fileInstruction = '工具路径约定：当前工作目录就是本生成单元目录。read 的 filePath 必须使用 "context.json"（读取结果时为 "result.json"），write/edit 的 filePath 必须使用 "result.json"。这些路径相对于当前工作目录；不要根据系统提示中的工程根目录或哈希拼接路径，不要把工程相对路径再次拼到当前目录。若路径被拒绝，先核对该约定，不得自行断言权限规则冲突。';
  const fingerprint = createHash('sha256').update(JSON.stringify([model, context, prompt, fileInstruction])).digest('hex');
  const recoveryFile = path.join(directory, 'recovery.json');
  let recovery;
  try { recovery = JSON.parse(await readFile(recoveryFile, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const matchingRecovery = recovery?.fingerprint === fingerprint;
  if (!matchingRecovery) recovery = { fingerprint, sessionId: null, attempts: 0 };
  const persist = async () => {
    await writeFile(recoveryFile + '.tmp', JSON.stringify(recovery), { mode: 0o600 });
    await rename(recoveryFile + '.tmp', recoveryFile);
  };
  const state = { cancelled: false, sessionId: recovery.sessionId };
  let observedFailure = '';
  let validationFeedback = '';
  const runner = createProcessRunner({
    logs: { append: (_id, message) => log(message) }, timeoutMs: 15 * 60 * 1000,
    isStopping: () => signal.aborted,
    saveSession: async (_id, _stage, sessionId) => { recovery.sessionId = sessionId; await persist(); },
    parseEvent: line => {
      const event = parseOpenCodeEvent(line);
      if (event.error && /unavailable tool ['"]invalid['"]|invalid.*tool.*call/i.test(event.message || '')) observedFailure = 'tool_protocol';
      if (event.error && /权限拒绝|permission|not allowed|denied|prevents you|unauthorized|认证/i.test(event.message || '')) observedFailure = 'permission';
      return event;
    },
  });
  const cancel = () => { state.cancelled = true; runner.terminate(state); };
  signal.addEventListener('abort', cancel, { once: true });
  const readResult = async afterFailure => {
    const info = await lstat(output);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 700000) throw new Error('AI 输出必须为小于700KB的普通 JSON 文件');
    const result = JSON.parse(await readFile(output, 'utf8'));
    validateResult(result, { afterFailure });
    return result;
  };
  try {
    if (signal.aborted) throw new Error('任务已取消');
    // A previous process may have completed its write before the platform recorded the result.
    // Reuse it only for the same model, prompt and complete input, after current validation.
    if (matchingRecovery && recovery.sessionId && recovery.artifactReusable !== false) {
      let completed;
      try { completed = await readResult(true); }
      catch (error) { if (!['ENOENT'].includes(error.code)) await log('上次结果未通过当前单元校验，将重新生成当前单元。'); }
      if (completed) {
        await log('复用上次已完整写入且通过当前单元校验的结果，无需重新调用模型。');
        return completed;
      }
    }
    const executable = await resolveExecutable();
    for (;;) {
      if (signal.aborted) throw new Error('任务已取消');
      // Never accept a file left over from a previous process invocation.
      await rm(output, { force: true });
      observedFailure = '';
      const phaseInstruction = recovery.attempts ?
        '自动恢复本生成单元。保留已读上下文，必要时继续分页读取。仅使用已授权的 read/write/edit 工具写 result.json；禁止调用 invalid。不要复述读取过程，不输出完整能力包以外的额外文字。严格遵守当前阶段/生成单元形状；model 仅给精简提纲和缺口，不展开完整场景。压缩说明文字，保留所有必需ID和字段，不得靠删场景降低范围。' :
        '完整读取 context.json：先核对 inputManifest 的全部分片ID，再分页读到文件末尾；$textChunks 按顺序视为连续原文。按本阶段或生成单元契约写 result.json，不复述读取过程，model 只输出精简提纲与缺口。';
      const instruction = fileInstruction + '\n' + phaseInstruction + (validationFeedback ? '\n上轮结果校验失败，请修正后重新写出完整 result.json：' + validationFeedback : '');
      const args = ['run', instruction, '--agent', 'harmony-onboard', '--model', model, '--format', 'json', '--dir', directory];
      if (recovery.sessionId) args.push('--session', recovery.sessionId);
      let failure;
      try {
        await runner.program({ executable, args, cwd: directory,
          env: { ...process.env, OPENCODE_CONFIG: configFile, OPENCODE_CONFIG_CONTENT: JSON.stringify(config), OPENCODE_DB: path.join(directory, 'opencode.db') } },
          state, { id: 'onboarding', stageId: 'generate', cli: true });
      } catch (error) { failure = error; }
      recovery.artifactReusable = !signal.aborted && !state.cancelled &&
        (!failure || ['output_limit', 'tool_protocol'].includes(failure.codeCategory));
      await persist();
      if (signal.aborted || state.cancelled) throw new Error('任务已取消');
      // A terminal length/tool event can follow an already completed write.
      const recoverable = !failure || ['output_limit', 'tool_protocol'].includes(failure.codeCategory);
      let resultError;
      if (recoverable) {
        try {
          const result = await readResult(Boolean(failure));
          if (observedFailure === 'permission') await log('本轮曾有工具访问被拒绝，完整结果已通过当前单元校验，继续后续流程；权限边界保持不变。');
          return result;
        }
        catch (error) {
          resultError = error;
          if (error.codeCategory === 'model_validation') { failure = error; validationFeedback = error.message; }
          else if (!failure) failure = observedFailure === 'tool_protocol' ? executionError('模型工具调用无效，未写出有效结果', 'tool_protocol') :
            error.code === 'ENOENT' ? new Error('模型未写出 result.json；请检查本轮工具调用日志中的读写权限或模型执行错误，修复后重试当前阶段。') : error;
        }
      }
      if (observedFailure === 'permission' && recoverable && (!resultError || ['ENOENT','EACCES','EPERM'].includes(resultError.code)))
        throw executionError('本轮工具读写曾被权限拒绝，且未生成通过校验的 result.json；请检查被拒绝的路径及本阶段授权配置后重试。', 'permission');
      const code = failure?.codeCategory;
      if (code === 'output_limit' && context.recoveryStrategy === 'split' &&
        (!context.generationUnit || ['common','scenarios','scenario-fields'].includes(context.generationUnit.kind))) throw failure;
      if (!['output_limit', 'tool_protocol', 'model_validation'].includes(code) || recovery.attempts >= 2) throw failure;
      recovery.attempts++;
      await persist();
      await onRecovery({ attempt: recovery.attempts, maxAttempts: 2, reason: code });
      await log(`正在自动恢复 · 第 ${recovery.attempts}/2 次 · ${code === 'model_validation' ? '修正文档ID覆盖差异' : code === 'output_limit' ? '输出超限，精简当前单元' : '修复无效工具调用'}`);
    }
  } finally { signal.removeEventListener('abort', cancel); }
}
