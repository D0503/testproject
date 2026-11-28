// Optional installed-OpenCode integration check. The debug tool entry executes
// real write tools and permission evaluation without making a model request.
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, access, realpath, rm} from 'node:fs/promises';
import {execFile, execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildOpenCodeCommand, resolveOpenCodeExecutable} from '../lib/backends/opencode.mjs';

const root = await realpath(await mkdtemp(path.join(tmpdir(), 'review-permission-smoke-')));
const run = promisify(execFile);
try {
  execFileSync('git', ['init', '-q', root]);
  const workspace = path.join(root, 'data/runs/task/run');
  const directory = path.join(workspace, 'stages/quality/review-groups/PLAN/attempt-2');
  await mkdir(directory, {recursive: true});
  const context = path.join(directory, 'context.json'); await writeFile(context, 'original context');
  const resultPath = path.join(directory, 'result.json'), recordsPath = path.join(directory, 'records.jsonl');
  const forbidden = path.join(workspace, 'stages/quality/review-groups/G01/forbidden.json');
  const command = buildOpenCodeCommand({executable: await resolveOpenCodeExecutable(), workspace,
    engineRoot: fileURLToPath(new URL('../engine', import.meta.url)), settings: {model: 'localfixture/test'},
    task: {mode: 'review', stageId: 'quality', reviewWorker: {role: 'plan', directory}, allowedScripts: [], reviewReadOnlyPaths: [context]}, prompt: 'offline tool check'});
  const config = JSON.parse(command.env.OPENCODE_CONFIG_CONTENT);
  config.provider = {localfixture: {npm: '@ai-sdk/openai-compatible', name: 'Offline tool fixture',
    options: {baseURL: 'http://127.0.0.1:1/v1', apiKey: 'unused'}, models: {test: {name: 'test'}}}};
  command.env.OPENCODE_CONFIG_CONTENT = JSON.stringify(config);
  command.env.OPENCODE_DISABLE_MODELS_FETCH = 'true';
  const write = (filePath, content) => run(command.executable,
    ['debug', 'agent', 'harmony-review-plan', '--tool', 'write', '--params', JSON.stringify({filePath, content}), '--pure'],
    {cwd: command.cwd, env: command.env, timeout: 20000, maxBuffer: 512 * 1024});
  await write(recordsPath, '{"kind":"metadata","value":{"fixture":true}}\n');
  await write(resultPath, '{"status":"completed","summary":"fixture"}');
  for (const file of [forbidden, context]) await assert.rejects(write(file, 'must be denied'), error => {
    assert.match(error.stderr || error.stdout || error.message, /DeniedError|prevents you|denied/i); return true;
  });
  assert.equal(JSON.parse(await readFile(resultPath, 'utf8')).status, 'completed');
  assert.match(await readFile(recordsPath, 'utf8'), /metadata/);
  assert.equal(await readFile(context, 'utf8'), 'original context');
  await assert.rejects(access(forbidden));
  console.log('PASS: actual OpenCode write created PLAN records/result; context and other group writes denied. No model request.');
} finally {await rm(root, {recursive: true, force: true});}
