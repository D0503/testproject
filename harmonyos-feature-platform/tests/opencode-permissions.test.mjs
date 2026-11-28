import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, realpath, rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {buildOpenCodeCommand} from '../lib/backends/opencode.mjs';

// OpenCode asks edit/write permissions using relative(instance.worktree, file).
// Exercise the effective last matching rule, not merely presence of an allow key.
const match = (pattern, value) => new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$').test(value);
function action(rules, value) {
  return Object.entries(rules).filter(([pattern]) => match(pattern, value)).at(-1)?.[1];
}
async function fixture(t, git = true) {
  const temporary = await mkdtemp(path.join(tmpdir(), 'opencode-permissions-'));
  t.after(() => rm(temporary, {recursive: true, force: true}));
  const root = await realpath(temporary);
  if (git) execFileSync('git', ['init', '-q', root]);
  const workspace = path.join(root, 'data/runs/task/run');
  const directory = path.join(workspace, 'stages/quality/review-groups/PLAN/attempt-2');
  await mkdir(directory, {recursive: true});
  const context = path.join(directory, 'context.json'); await writeFile(context, '{}');
  const engineRoot = path.resolve('engine'), sdk = path.join(root, 'sdk');
  const command = buildOpenCodeCommand({executable: 'opencode', workspace, engineRoot, settings: {model: 'provider/test', sdk},
    task: {mode: 'review', stageId: 'quality', reviewWorker: {role: 'plan', directory}, allowedScripts: [], reviewReadOnlyPaths: [context]}, prompt: 'test'});
  const permission = JSON.parse(command.env.OPENCODE_CONFIG_CONTENT).permission;
  return {root, workspace, directory, context, sdk, engineRoot, permission};
}

for (const git of [true, false]) test(`实际路径匹配：${git ? '嵌套 Git 工作树' : '非 Git 全局工程'}的 PLAN 可写产物且保护范围不扩大`, async t => {
  const f = await fixture(t, git), worktree = git ? f.root : path.parse(f.root).root;
  const decide = file => action(f.permission.edit, path.relative(worktree, file));
  for (const name of ['records.jsonl', 'result.json']) assert.equal(decide(path.join(f.directory, name)), 'allow');
  for (const file of [f.context, path.join(f.directory, 'opencode.db'), path.join(f.directory, 'opencode.db-wal'),
    path.join(f.workspace, 'stages/quality/review-groups/ledger.json'),
    path.join(f.workspace, 'stages/quality/review-groups/G01/attempt-1/result.json'),
    path.join(f.root, 'stages/quality/review-groups/PLAN/attempt-2/result.json'),
    path.join(f.sdk, 'declaration.d.ts'), path.join(f.engineRoot, 'SKILL.md')]) assert.equal(decide(file), 'deny', file);
});

test('主审前序产物与输入的 deny 也按 Git 工作树匹配', async t => {
  const f = await fixture(t);
  const protectedFile = path.join(f.workspace, 'work/preflight.json');
  const command = buildOpenCodeCommand({executable: 'opencode', workspace: f.workspace, engineRoot: f.engineRoot, settings: {model: 'provider/test'},
    task: {mode: 'review', stageId: 'evidence', stages: [{status: 'completed', outputs: [{path: protectedFile}]}]}, prompt: 'test'});
  const permission = JSON.parse(command.env.OPENCODE_CONFIG_CONTENT).permission;
  assert.equal(action(permission.edit, path.relative(f.root, protectedFile)), 'deny');
  assert.equal(action(permission.edit, path.relative(f.root, path.join(f.workspace, 'stages/evidence/records.jsonl'))), 'allow');
});
