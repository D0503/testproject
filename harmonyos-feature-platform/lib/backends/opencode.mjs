import { isContinuousReview, reviewSystemInstructions } from '../review-agent.mjs';
import { engineSkillName } from '../engine-skill.mjs';
import { fileReadingInstructions } from '../file-reading-instructions.mjs';
import { access } from 'node:fs/promises';
import { constants, realpathSync, readFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import { devecoEnvironment } from '../deveco-environment.mjs';

export function hasEmptyAssistantMessage(error) {
  return /message at position \d+ with role ['"]assistant['"] must not be empty/i.test(String(error || ''));
}

export async function resolveOpenCodeExecutable(explicit = process.env.OPENCODE_EXECUTABLE) {
  const names = process.platform === 'win32' ? ['opencode.exe', 'opencode.cmd'] : ['opencode'];
  const candidates = explicit
    ? [explicit]
    : [
        ...(process.env.PATH || '').split(path.delimiter),
        path.join(os.homedir(), '.opencode/bin'),
        path.join(os.homedir(), '.local/bin'),
        '/opt/homebrew/bin',
        '/usr/local/bin',
      ].flatMap((dir) => names.map((name) => path.join(dir, name)));
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {}
  }
  throw new Error('未找到 OpenCode CLI，请安装或设置 OPENCODE_EXECUTABLE');
}
import { resourceRoot } from '../agent-resources.mjs';
import { validModel } from '../model-config.mjs';
export function buildOpenCodeCommand({
  executable,
  task,
  settings,
  workspace,
  engineRoot,
  sourcePath,
  projectPath,
  delivery,
  prompt,
  tempDirectory,
}) {
  const stageId = task.stageId || (task.mode === 'development' ? 'resolve' : 'quality'),
    agentRoot = task.agentResourceRoot || resourceRoot(task.mode || 'review');
  const template = JSON.parse(readFileSync(path.join(agentRoot, 'opencode.json'), 'utf8')),
    agentName = task.reviewWorker ? 'harmony-review-' + task.reviewWorker.role : isContinuousReview(task, stageId) ? 'harmony-review' : 'harmony-' + stageId,
    resourceAgent = template.agent?.[agentName];
  if (!resourceAgent) throw new Error('Agent 资源未定义阶段：' + stageId);
  const model = settings.model;
  if (!validModel(model)) throw new Error('必须配置 provider/model');
  // 审查完整规则与检查点协议在这里统一注入，开发阶段沿用独立职责。
  const instruction = readFileSync(path.join(agentRoot, 'prompts', (task.reviewWorker ? 'review-' + task.reviewWorker.role : stageId) + '.md'), 'utf8'),
    skill = readFileSync(path.join(agentRoot, 'skills/platform/SKILL.md'), 'utf8');
  const canonical = (base) => {
    try {
      return realpathSync(base);
    } catch {
      return base;
    }
  };
  const requestedWorkspace = workspace;
  workspace = canonical(workspace);
  // OpenCode's edit/write/apply_patch tools ask for paths relative to the Git
  // worktree, which can be an ancestor of this task's working directory.
  // Outside Git, OpenCode uses the filesystem root for its global project.
  let worktree = path.parse(workspace).root;
  try {
    worktree = canonical(execFileSync('git', ['-C', workspace, 'rev-parse', '--show-toplevel'],
      {encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore']}).trim());
  } catch {}
  const permissionAliases = base => {
    const resolved = canonical(base), relative = path.relative(workspace, resolved);
    const aliases = new Set([base, resolved]);
    if (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))
      aliases.add(path.join(requestedWorkspace, relative));
    return [...new Set([...aliases].flatMap(alias => [alias, path.relative(worktree, alias)]))].filter(Boolean);
  };
  engineRoot = canonical(engineRoot);
  if (delivery) delivery = canonical(delivery);
  if (sourcePath) sourcePath = canonical(sourcePath);
  if (projectPath) projectPath = canonical(projectPath);
  const tree = (base) => [base, base + '/**'];
  const readRoots = [
    workspace,
    ...(delivery ? [delivery] : []),
    engineRoot,
    agentRoot,
    ...[sourcePath, projectPath, settings.sdk].filter(Boolean),
  ];
  const writeRoots = [
    workspace,
    ...(delivery ? [delivery] : []),
    ...(task.mode === 'development' && task.allowProjectEdit !== false && projectPath ? [projectPath] : []),
  ];
  const rules = (roots) =>
    Object.fromEntries([
      ['*', 'allow'],
      ['../*', 'deny'],
      ['..\\*', 'deny'],
      ...roots
        .flatMap((base) => permissionAliases(base).flatMap(tree))
        .map((p) => [p, 'allow']),
    ]);
  const externalRules = Object.fromEntries([['*', 'deny'], ...readRoots.flatMap(tree).map((p) => [p, 'allow'])]);
  const scriptNames = task.allowedScripts === undefined ? ['*'] : task.allowedScripts;
  const bash = { '*': 'deny', 'git status*': 'allow', 'git diff*': 'allow', 'git log*': 'allow' };
  // Agent shell execution is limited to the engine's established entry points.
  for (const name of scriptNames) {
    for (const quoted of [false, true]) {
      const target = quoted ? '"' + engineRoot + '/scripts/' + name + '"' : engineRoot + '/scripts/' + name;
      const suffix = name === '*' ? '.mjs' : '';
      bash['node ' + target + suffix] = 'allow';
      bash['node ' + target + suffix + ' *'] = 'allow';
    }
  }
  const edits = rules(writeRoots);
  if (task.reviewWorker) {
    const workerDirectory = canonical(task.reviewWorker.directory);
    const rel = path.relative(workspace, workerDirectory);
    if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw new Error('审查组输出目录必须位于任务工作目录内');
    for (const key of Object.keys(edits)) delete edits[key];
    edits['*'] = 'deny';
    for (const alias of permissionAliases(task.reviewWorker.directory)) for (const pattern of tree(alias)) edits[pattern] = 'allow';
  }
  const denyEdits = (base) => {
    for (const alias of permissionAliases(base))
      for (const pattern of tree(alias)) edits[pattern] = 'deny';
  };
  denyEdits(agentRoot);
  denyEdits(engineRoot);
  if (settings.sdk) denyEdits(settings.sdk);
  if (sourcePath) denyEdits(sourcePath);
  // Independent review processes must not contend on the parent session database.
  // Keep SQLite and its sidecars outside the worker's editable output surface.
  const databaseName=task.reviewWorker?.databaseName || 'opencode.db';
  if (!/^opencode(?:-recovery-[a-f0-9-]+)?\.db$/.test(databaseName)) throw new Error('审查会话数据库名称无效');
  const database = path.join(task.reviewWorker ? canonical(task.reviewWorker.directory) : workspace, databaseName);
  if (task.reviewWorker) for (const suffix of ['', '-wal', '-shm', '-journal'])
    denyEdits(path.join(canonical(task.reviewWorker.directory),'opencode.db')+suffix);
  if (task.reviewWorker) for (const suffix of ['', '-wal', '-shm', '-journal']) denyEdits(database + suffix);
  // Demo projects live under the writable delivery directory: deny them explicitly
  // after implementation, even when this invocation continues the same session.
  if (projectPath && task.allowProjectEdit === false) denyEdits(projectPath);
  if (task.recoveryReadOnly && delivery) denyEdits(delivery);
  if (task.allowProjectEdit === false) for (const demo of task.context?.implement?.demos || []) denyEdits(canonical(demo.project));
  const permission = {
    '*': 'deny',
    read: { ...rules(readRoots), '*.env': 'deny', '*.env.*': 'deny', '**/media-originals/**': 'deny' },
    edit: edits,
    external_directory: externalRules,
    skill: { '*': 'deny', [engineSkillName]: 'allow' },
    glob: 'allow',
    grep: 'allow',
    webfetch: task.reviewWorker ? 'deny' : 'allow',
    websearch: task.reviewWorker ? 'deny' : 'allow',
    bash,
    task: 'deny',
    question: 'deny',
  };
  for (const file of task.protectedPaths || []) {
    for (const alias of permissionAliases(file)) {
      permission.read[alias] = 'deny';
      permission.edit[alias] = 'deny';
    }
  }
  for (const stage of task.stages || []) {
    if (stage.status !== 'completed') continue;
    for (const output of stage.outputs || []) denyEdits(output.path);
  }
  if (task.mode === 'review' && task.context?.prepare?.inputPath)
    denyEdits(task.context.prepare.inputPath);
  for (const protectedPath of task.reviewReadOnlyPaths || []) denyEdits(protectedPath);
  const fullReview = isContinuousReview(task, stageId) ? reviewSystemInstructions(engineRoot) : '';
  const shellInstructions = [
    fileReadingInstructions,
    '媒体审查偏好：忽略 GIF 动图，不读取或发送给模型。旧冻结目录中已有 GIF 也跳过；保留来源记录，动效相关内容记为未核验，不据此宣称通过。',
    '当前阶段 Shell 权限：仅允许 git status、git diff、git log，以及下列引擎入口。',
    ...scriptNames.map(name => `node "${engineRoot}/scripts/${name === '*' ? '*.mjs' : name}" <参数>`),
    '文件读取、搜索、编辑请使用 read、glob、grep、edit/write 工具；不要使用 bash 执行 ls、cat、find、cp、mkdir、内联 node/python 或直接调用构建工具。',
    '脚本须使用上面的绝对路径与 node 命令独立调用，不要附加 cd、环境变量前缀、管道或命令串联。',
    '遇到权限拒绝时不要重试同一命令或改用其他解释器绕过；改用已有授权工具。若没有授权入口，返回 waiting，说明所需操作和被拒绝命令。',
  ].join('\n');
  const config = {
    ...template,
    model,
    permission,
    // Bind discovery to this run's frozen engine, even if OpenCode resolves a
    // different project directory while restoring a session.
    skills: { ...template.skills, paths: [engineRoot] },
    agent: { [agentName]: { ...resourceAgent, model, permission, prompt: [fullReview, instruction, skill, shellInstructions].filter(Boolean).join('\n\n') } },
  };
  const args = ['run', prompt, '--agent', agentName, '--format', 'json'];
  if (task.resuming && task.sessionId) args.push('--session', task.sessionId);
  args.push('--model', model);
  return {
    executable,
    args,
    cwd: workspace,
    env: {
      ...devecoEnvironment(settings),
      ...(tempDirectory ? {TMPDIR:tempDirectory, TMP:tempDirectory, TEMP:tempDirectory} : {}),
      OPENCODE_CONFIG: path.join(agentRoot, 'opencode.json'),
      OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
      OPENCODE_DB: database,
      LANG: 'zh_CN.UTF-8',
      PYTHONIOENCODING: 'utf-8',
    },
  };
}
export function parseOpenCodeEvent(line) {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    return { message: String(line), error: false };
  }
  const part = event.part || {};
  if (event.type === 'error')
    return {
      error: true,
      message:
        'OpenCode 错误：' +
        (event.error?.data?.message || event.error?.message || JSON.stringify(event.error || event)),
    };
  if (event.type === 'text') return { message: part.text || '', sessionId: event.sessionID };
  if (event.type === 'tool_use')
    return {
      message: `工具 ${part.tool || 'unknown'}：${part.state?.status || '执行中'}${part.state?.error ? ' · ' + (/The user has specified a rule which prevents you/.test(String(part.state.error)) ? '当前阶段权限拒绝此命令；请使用已授权工具或阶段脚本，不要重复尝试。' : String(part.state.error).slice(0, 1200)) : ''}`,
      error: part.state?.status === 'error',
      toolError: !/unavailable tool ['"]invalid['"]|invalid.*tool.*call/i.test(part.state?.error || ''),
      sessionId: event.sessionID,
    };
  if (event.type === 'step_finish' && part.reason === 'length')
    return { error: true, message: '模型输出截断：达到输出上限，请分批生成后恢复。', sessionId: event.sessionID };
  if (event.type === 'step_finish')
    return {
      message: part.reason === 'tool-calls' ? '' : `模型输出结束：${part.reason || 'unknown'}`,
      sessionId: event.sessionID,
    };
  return { message: '', sessionId: event.sessionID };
}
