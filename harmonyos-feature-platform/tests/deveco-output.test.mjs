import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDevecoJson,parseDevecoLayout} from '../engine/scripts/lib/deveco-output.mjs';
import {listInstalledEmulators} from '../engine/scripts/list-installed-emulators.mjs';

test('CLI 输出只解析开头的完整 JSON，单独保留已识别的提示与原始文本',()=>{
  const value={attributes:{text:'含 } [ 及 \\"引号\\"',bounds:'[0,0][20,30]'},children:[{attributes:{id:'card'}}]};
  const notice='New version 2.7.0 available, run `devecocli update` to upgrade';
  const raw='\uFEFF'+JSON.stringify(value,null,2)+'\n\u001b[33m'+notice+'\u001b[0m\n';
  const parsed=parseDevecoLayout(raw);
  assert.deepEqual(parsed.value,value);assert.deepEqual(parsed.notices,[notice]);assert.equal(parsed.raw,raw);
  assert.deepEqual(JSON.parse(parsed.content),value);
  assert.deepEqual(parseDevecoJson('[1,{"x":"} [ \\\""}]\nUpdate available.').value,[1,{x:'} [ "'}]);
});
test('拒绝前缀杂音、未知尾随内容、第二个 JSON、损坏或非结构化数据',()=>{
  for(const raw of ['warning\n{"attributes":{}}','{"attributes":{}}\n{"x":1}',
    '{"attributes":{}}\nUnexpected failure','{"attributes":{}}\nNew version 1 available ERROR: install failed',
    '{"attributes":{','{"attributes":[]}','{"children":{}}','{"irrelevant":"value"}'])
    assert.throws(()=>parseDevecoLayout(raw),undefined,raw);
});
test('模拟器清单只接受数组并拒绝未知尾随信息',async()=>{
  const list=await listInstalledEmulators({commandRunner:async()=>JSON.stringify([{name:'phone'}])+'\nA new version 9.1 is available.'});
  assert.equal(list.candidates[0].name,'phone');
  await assert.rejects(listInstalledEmulators({commandRunner:async()=>'{"name":"phone"}'}),/预期为数组/);
  await assert.rejects(listInstalledEmulators({commandRunner:async()=>'[]\n{"error":"failure"}'}),/未返回有效 JSON/);
});

test('兼容devecocli实际CLI与文档库双更新提示，保留原始输出且不吞掉错误',async()=>{
  const payload=[{name:'Mate 90',status:'stopped',deviceType:'phone',osVersion:'HarmonyOS 7.0.0(26.0.0)'}];
  const notices=['New cli version 1.3.11 available, run `devecocli update` to update',
    'New docs version 1.3.11 available, run `devecocli docs update` to upgrade'];
  const raw=JSON.stringify(payload,null,2)+'\n\n'+notices.join('\n');
  assert.deepEqual(parseDevecoJson(raw).notices,notices);
  assert.equal(parseDevecoJson(raw).raw,raw);
  const result=await listInstalledEmulators({commandRunner:async()=>({stdout:raw,stderr:''})});
  assert.equal(result.status,'selection_required');
  assert.equal(result.candidates[0].name,'Mate 90');
  for(const suffix of ['\nERROR: failed','\n{"error":"failed"}'])
    await assert.rejects(listInstalledEmulators({commandRunner:async()=>raw+suffix}),/未返回有效 JSON/);
  for(const line of ['New docs version 1.3.11 available, run `devecocli update` to upgrade',
    'New cli version 1.3.11 available, run `devecocli docs update` to update'])
    assert.throws(()=>parseDevecoJson(JSON.stringify(payload)+'\n'+line));
});
