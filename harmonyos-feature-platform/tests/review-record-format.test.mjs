import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectReviewRecordsFormat} from '../engine/scripts/lib/review-record-format.mjs';

test('一次修复所有缺最外层括号的记录，保留字符串、CRLF、BOM及逐行哈希',()=>{
 const row=JSON.stringify({kind:'findings',value:{id:'DOC-1',title:'字符串中的 }、{、引号"与反斜杠\\',nested:{text:'原文'}}});
 const raw='\uFEFF'+row.slice(0,-1)+'\r\n'+row+'\r\n'+row.slice(0,-1)+'  \r\n';
 const result=inspectReviewRecordsFormat(raw);
 assert.equal(result.repairs.length,2);assert.deepEqual(result.repairs.map(x=>x.line),[1,3]);assert.deepEqual(result.errors,[]);
 assert.equal(result.content,'\uFEFF'+row+'\r\n'+row+'\r\n'+row+'  \r\n');
 assert.notEqual(result.originalSha256,result.repairedSha256);
 for(const repair of result.repairs){assert.equal(repair.appended,'}');assert.match(repair.beforeSha256,/^[a-f0-9]{64}$/);}
});
test('字符串截断、内层未闭合、逗号缺失和多余括号均不猜测，汇总全部错误',()=>{
 const rows=['{"kind":"findings","value":{"id":"cut',
  '{"kind":"findings","value":{"id":"D1"',
  '{"kind":"findings" "value":{}}',
  '{"kind":"findings","value":{}}}',
  '{"kind":"findings","value":{"items":[1}',
  '{"kind":"findings","value":{"x":"}"}'];
 const result=inspectReviewRecordsFormat(rows.join('\n'));
 assert.deepEqual(result.errors.map(x=>x.line),[1,2,3,4,5]);
 assert.deepEqual(result.repairs.map(x=>x.line),[6]);
});
test('合法文件不重写，大小上限和空行仍受约束',()=>{
 const raw='\n{"kind":"findings","value":{"id":"D"}}\n';
 const result=inspectReviewRecordsFormat(raw);assert.equal(result.content,raw);assert.deepEqual(result.repairs,[]);
 assert.equal(result.originalSha256,result.repairedSha256);
 assert.equal(inspectReviewRecordsFormat(' '.repeat(65537)+'x').errors.length,1);
 assert.throws(()=>inspectReviewRecordsFormat('x'.repeat(32*1024*1024+1)),/32 MiB/);
});
