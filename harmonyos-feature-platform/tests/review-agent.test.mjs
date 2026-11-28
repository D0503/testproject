import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { reviewSystemInstructions, reviewReferenceFiles } from '../lib/review-agent.mjs';
import { buildOpenCodeCommand } from '../lib/backends/opencode.mjs';
const engineRoot = new URL('../engine', import.meta.url).pathname;

test('只注入公共审查规则，不夹带开发 Skill；阶段提示仅保留职责和输出', async t => {
  const instruction = reviewSystemInstructions(engineRoot);
  for (const file of reviewReferenceFiles) assert.ok(instruction.includes(file), file);
  assert.match(instruction, /平台自身 skill/);
  assert.match(instruction, /同一作用域/);
  assert.doesNotMatch(instruction, /source-review|harmonyos-feature-engineering2|projectResource/);
  assert.doesNotMatch(instruction, /## code-development-validation|同一 Demo 优先/);
  const quality=await readFile(new URL('../agent-review/prompts/quality.md',import.meta.url),'utf8');
  const evidence=await readFile(new URL('../agent-review/prompts/evidence.md',import.meta.url),'utf8');
  assert.match(quality,/首次审查.*全部已选文档/);
  assert.match(evidence,/只继续未覆盖范围/);
  assert.match(evidence,/阅读记录不足.*补读/);
  for(const prompt of [quality,evidence]) assert.doesNotMatch(prompt,/kind 仅允许|finding.status、severity|核验可指定 focus/);
  const root = await mkdtemp(path.join(os.tmpdir(), 'platform-review-skill-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const file of ['SKILL.md', ...reviewReferenceFiles]) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), await readFile(path.join(engineRoot, file)));
  }
  await writeFile(path.join(root, 'SKILL.md'), '# DEVELOPMENT-ONLY\n开发流程不应注入审查');
  await writeFile(path.join(root,reviewReferenceFiles[0]),'# PLATFORM-ONLY-RULE\n同一作用域');
  const custom = reviewSystemInstructions(root);
  assert.match(custom, /PLATFORM-ONLY-RULE/);
  assert.doesNotMatch(custom,/DEVELOPMENT-ONLY/);
  await rm(path.join(root, reviewReferenceFiles[0]));
  assert.throws(() => reviewSystemInstructions(root), /ENOENT/);
});

test('持续审查使用同一 Agent，允许必要取证并保护前序文件与原始输入', () => {
  for (const stageId of ['quality', 'evidence']) {
    const result = buildOpenCodeCommand({ executable: 'opencode', task: {
      mode: 'review', stageId, resuming: true, sessionId: 'same-session',
      context: { prepare: { inputPath: '/run/frozen' } },
      stages: [{ id: 'prepare', status: 'completed', outputs: [{ path: '/run/work/preflight.json' }] }],
      allowedScripts: ['fetch-doc.mjs', 'extract-json.mjs'],
    }, settings: { model: 'same/model' }, workspace: '/run', engineRoot, prompt: '检查点数据' });
    const config = JSON.parse(result.env.OPENCODE_CONFIG_CONTENT);
    assert.equal(result.args[result.args.indexOf('--agent') + 1], 'harmony-review');
    assert.equal(result.args[result.args.indexOf('--session') + 1], 'same-session');
    assert.equal(config.permission.edit['/run/frozen/**'], 'deny');
    assert.equal(config.permission.edit['/run/work/preflight.json'], 'deny');
    assert.equal(config.permission.bash['*'], 'deny');
    assert.match(config.agent['harmony-review'].prompt, /跨文档/);
  }
});

test('开发共享会话时按当前阶段重建权限，验证不能修改交付目录内的 Demo',()=>{
  const project='/run/output/demo';
  for(const stageId of ['criteria','implement','verify']) {
    const script=stageId==='verify'?'verify-development.mjs':'snapshot-project-files.mjs';
    const command=buildOpenCodeCommand({executable:'opencode',task:{mode:'development',stageId,
      resuming:true,sessionId:'shared-development',allowProjectEdit:stageId==='implement',allowedScripts:stageId==='criteria'?[]:[script],
      stages:[{id:'criteria',status:'completed',outputs:[{path:'/run/work/criteria.json'}]}]},
      settings:{model:'same/model'},workspace:'/run',engineRoot,projectPath:project,delivery:'/run/output',prompt:'当前阶段'});
    const config=JSON.parse(command.env.OPENCODE_CONFIG_CONTENT);
    assert.equal(command.args[command.args.indexOf('--session')+1],'shared-development');
    assert.equal(command.args[command.args.indexOf('--agent')+1],'harmony-'+stageId);
    assert.equal(config.permission.edit[project+'/**'],stageId==='implement'?'allow':'deny');
    assert.equal(config.permission.edit['/run/work/criteria.json'],'deny');
    assert.equal(config.permission.task,'deny');
    assert.equal(config.permission.bash['*'],'deny');
    if(stageId==='verify')assert.equal(Object.keys(config.permission.bash).some(key=>key.includes('snapshot-project-files.mjs')),false);
  }
});
