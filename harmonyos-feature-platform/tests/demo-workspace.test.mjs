import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,realpath,rm} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import path from 'node:path';
import {buildOpenCodeCommand} from '../lib/backends/opencode.mjs';
import {captureFileBaseline} from '../engine/scripts/snapshot-project-files.mjs';
import {checkpointOutputs,scopedFile} from '../lib/workflow.mjs';
const execute=promisify(execFile);

test('平台启动的 Demo 准备脚本将真实场景基线写入本轮工作区而不放宽越界检查',async t=>{
  const root=await realpath(await mkdtemp(path.join(os.tmpdir(),'demo-workspace-')));t.after(()=>rm(root,{recursive:true,force:true}));
  const workspace=path.join(root,'run'),delivery=path.join(root,'delivery'),tmp=path.join(workspace,'work','tmp');
  await mkdir(tmp,{recursive:true});await mkdir(delivery);
  const command=buildOpenCodeCommand({executable:'opencode',task:{mode:'development',stageId:'implement'},
    settings:{model:'test/model'},workspace,delivery,engineRoot:path.resolve('engine'),prompt:'fixture',tempDirectory:tmp});
  assert.equal(command.env.TMPDIR,tmp);assert.equal(command.env.TMP,tmp);assert.equal(command.env.TEMP,tmp);
  const {stdout}=await execute(process.execPath,[path.resolve('engine/scripts/prepare-demo-output.mjs'),
    '--root',delivery,'--feature','live-form','--demo-id','D01','--scenarios','LF-S001,LF-S002'],{env:command.env});
  const output=JSON.parse(stdout);assert.ok(output.workDirectory.startsWith(tmp+path.sep));
  await mkdir(output.projectDirectory,{recursive:true});
  const baselines=Object.values(output.scenarioOutputs).map(item=>item.baseline);
  for(const baseline of baselines)await writeFile(baseline,JSON.stringify(await captureFileBaseline(output.projectDirectory,['entry/new.ets'])));
  assert.equal((await checkpointOutputs(baselines,[workspace,delivery])).length,2);
  const foreign=path.join(root,'foreign.json');await writeFile(foreign,'{}');
  await assert.rejects(scopedFile(foreign,[workspace,delivery]),/不在本轮工作目录/);
});
