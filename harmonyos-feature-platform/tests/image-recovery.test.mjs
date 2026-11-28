import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,symlink} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {png} from './png-fixture.mjs';
import {inspectImageFailure,temporaryImageFailure} from '../lib/image-recovery.mjs';

test('只检查明确指定且位于本轮目录的完整 PNG',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'image-recovery-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const file=path.join(root,'图 image.png');await writeFile(file,png());
  assert.equal((await inspectImageFailure(`image "${file}" transfer timeout`,[root])).status,'valid');
  await writeFile(file,Buffer.from('not png'));
  const invalid=await inspectImageFailure(`failed to decode image "${file}"`,[root]);
  assert.equal(invalid.status,'invalid');assert.ok(invalid.file.endsWith('图 image.png'));
  assert.equal((await inspectImageFailure('failed to decode image: unknown.png',[root])).status,'unknown');
  assert.equal((await inspectImageFailure(`failed to decode image "${file}" and "${file}"`,[root])).status,'unknown');
  assert.equal(await inspectImageFailure(`network timeout "${file}"`,[root]),null);
  const outside=await mkdtemp(path.join(os.tmpdir(),'image-outside-'));t.after(()=>rm(outside,{recursive:true,force:true}));
  const external=path.join(outside,'bad.png');await writeFile(external,Buffer.from('bad'));
  const link=path.join(root,'link.png');await symlink(external,link);
  assert.equal((await inspectImageFailure(`failed to decode image "${link}"`,[root])).status,'unknown');
});
test('只有明确的临时传输异常允许原会话重试，解码失败不得冒充临时错误',()=>{
  assert.equal(temporaryImageFailure('image /run/p.png transfer timeout'),true);
  assert.equal(temporaryImageFailure('image /run/p.png HTTP 503'),true);
  assert.equal(temporaryImageFailure('image /run/p.png failed to decode: timeout'),false);
  assert.equal(temporaryImageFailure('network timeout'),false);
});
