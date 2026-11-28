import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {engineFiles,filesHash} from '../lib/capability-versions.mjs';
import {upgradeAppInfoFix} from '../lib/engine-app-info-fix.mjs';
import {engineSkillRoot} from '../lib/engine-skill.mjs';
import {checkpointOutputs} from '../lib/workflow.mjs';

async function fixture(t) {
  const root=await mkdtemp(path.join(os.tmpdir(),'app-info-fix-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const source=path.join(root,'engine'),workspace=path.join(root,'workspace'),snapshot=engineSkillRoot(workspace);
  await mkdir(path.join(source,'scripts'),{recursive:true});await mkdir(path.join(snapshot,'scripts'),{recursive:true});
  const current=await readFile('engine/scripts/verify-development.mjs','utf8');
  const start=current.indexOf('      let value = null;\n      if (info.exitCode === 0) {',current.indexOf('const installedPackage'));
  const end=current.indexOf('\n      return {info,stamp};',start);
  assert.ok(start>0 && end>start);
  const old=current.slice(0,start)+`      const value = info.exitCode === 0 ? parseDevecoJson(info.stdout).value : null;\n      const stamp = value?.updateTime == null ? null : JSON.stringify([value.name,value.versionCode,value.installTime,value.updateTime]);`+current.slice(end);
  await writeFile(path.join(source,'scripts/verify-development.mjs'),current);
  await writeFile(path.join(snapshot,'scripts/verify-development.mjs'),old);
  const baseline=path.join(workspace,'baseline.json');await writeFile(baseline,'original');
  const outputs=await checkpointOutputs([baseline],[workspace]);
  return {source,workspace,snapshot,baseline,old,current,task:{workspace,capabilityBinding:{engineHash:filesHash(await engineFiles(snapshot))},stages:[{status:'completed',name:'实施',outputs}]}};
}
test('只迁移已知解析修复，验证检查点并登记新旧哈希',async t=>{
  const f=await fixture(t);let binding;
  const result=await upgradeAppInfoFix({engineRoot:f.source,task:f.task,commit:async value=>{binding=value;}});
  assert.equal(result.oldHash,f.task.capabilityBinding.engineHash);assert.equal(result.newHash,filesHash(await engineFiles(f.source)));
  assert.deepEqual(binding,result);assert.equal(await readFile(path.join(f.snapshot,'scripts/verify-development.mjs'),'utf8'),f.current);
});
test('其他能力差异、检查点被篡改或绑定写入失败时不接纳更新',async t=>{
  const f=await fixture(t),file=path.join(f.snapshot,'scripts/verify-development.mjs');
  await writeFile(path.join(f.source,'unrelated'),'changed');
  assert.equal(await upgradeAppInfoFix({engineRoot:f.source,task:f.task,commit:async()=>assert.fail()}),null);
  await rm(path.join(f.source,'unrelated'));await writeFile(f.baseline,'tampered');
  await assert.rejects(upgradeAppInfoFix({engineRoot:f.source,task:f.task,commit:async()=>assert.fail()}),/产物已变化/);
  await writeFile(f.baseline,'original');
  await assert.rejects(upgradeAppInfoFix({engineRoot:f.source,task:f.task,commit:async()=>{throw new Error('store failed');}}),/store failed/);
  assert.equal(await readFile(file,'utf8'),f.old);
});
