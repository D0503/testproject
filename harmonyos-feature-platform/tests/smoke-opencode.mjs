// Optional live smoke test. Uses the user's configured default model and authentication.
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { resolveOpenCodeExecutable, buildOpenCodeCommand, parseOpenCodeEvent } from '../lib/backends/opencode.mjs';
const workspace = await mkdtemp(path.join(os.tmpdir(), 'harmony-opencode-smoke-'));
const executable = await resolveOpenCodeExecutable();
const command = buildOpenCodeCommand({
  executable,
  workspace,
  engineRoot: workspace,
  task: { mode: 'review' },
  settings: { model: process.env.OPENCODE_SMOKE_MODEL || 'zhipuai-coding-plan/glm-5.3' },
  prompt: '这是 CLI 连通性检查。不要调用工具，不读取或修改任何文件。只回复 HARMONY_OPENCODE_OK。',
});
const child = spawn(command.executable, command.args, {
  cwd: command.cwd,
  env: command.env,
  detached: process.platform !== 'win32',
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '',
  errors = '';
child.stdout.on('data', (chunk) => (output += chunk));
child.stderr.on('data', (chunk) => (errors += chunk));
const timer = setTimeout(() => {
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}, 60000);
const code = await new Promise((resolve, reject) => {
  child.once('error', reject);
  child.once('close', resolve);
});
clearTimeout(timer);
const events = output.split('\n').filter(Boolean).map(parseOpenCodeEvent);
const success =
  code === 0 && events.some((e) => e.message.includes('HARMONY_OPENCODE_OK')) && !events.some((e) => e.error);
console.log(
  JSON.stringify(
    {
      success,
      exitCode: code,
      receivedText: events.some((e) => e.message.includes('HARMONY_OPENCODE_OK')),
      error: events.find((e) => e.error)?.message || (!success ? errors.slice(-800) : undefined),
    },
    null,
    2,
  ),
);
if (!success) process.exitCode = 1;
