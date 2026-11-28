import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {png,chunk} from './png-fixture.mjs';
import {validateAndRepairPng} from '../engine/scripts/lib/png-integrity.mjs';
import {captureSnapshotMedia} from '../engine/scripts/lib/snapshot-media.mjs';
test('只移除损坏文本块，保留像素；拒绝损坏关键块及截断文件',()=>{
 const bad=chunk('zTXt',Buffer.from('metadata'));bad[bad.length-1]^=1;
 const original=png([bad]),fixed=validateAndRepairPng(original),valid=validateAndRepairPng(png());
 assert.equal(fixed.repaired,true);assert.equal(fixed.pixelDataSha256,valid.pixelDataSha256);
 assert.deepEqual(fixed.bytes,png());assert.equal(validateAndRepairPng(fixed.bytes).repaired,false);
 const corrupt=png();corrupt[29]^=1;assert.throws(()=>validateAndRepairPng(corrupt),/CRC/);
 assert.throws(()=>validateAndRepairPng(png().subarray(0,-3)),/截断|长度/);
 assert.throws(()=>validateAndRepairPng(Buffer.from('not png')),/签名/);
});
test('冻结保存原图和修复记录，正文仅引用校验后的副本',async t=>{
 const root=await mkdtemp(join(tmpdir(),'png-repair-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const bad=chunk('zTXt',Buffer.from('metadata'));bad[bad.length-1]^=1;const original=png([bad]);
 const result=await captureSnapshotMedia('![图](https://contentcenter-vali-drcn.dbankcdn.cn/a.png)',root,async()=>new Response(original,{headers:{'content-type':'image/png'}}));
 const item=result.media[0];assert.equal(item.status,'captured');assert.ok(item.repair);
 assert.deepEqual(await readFile(join(root,item.originalLocalPath)),original);
 assert.deepEqual(await readFile(join(root,item.localPath)),png());assert.notEqual(item.originalSha256,item.sha256);
 assert.ok(result.markdown.includes(item.localPath));assert.ok(!result.markdown.includes(item.originalLocalPath));
});
