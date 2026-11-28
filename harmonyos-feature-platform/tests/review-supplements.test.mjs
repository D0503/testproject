import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,realpath} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {prepareReview} from '../engine/scripts/prepare-review.mjs';
import {buildReviewScope} from '../lib/review-coverage.mjs';

test('官网快照和本地补充资料共同预检、统计与进入范围，保留补充图片解析目录',async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'review-supplement-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const primary=path.join(root,'official'),extra=path.join(root,'extra');
  await mkdir(primary);await mkdir(extra);
  const source=path.join(primary,'guide.md'),supplement=path.join(extra,'guide.md');
  await writeFile(source,'# 官网资料\n\n接口 `officialCall()`。');
  await writeFile(supplement,'# 补充资料\n\n调用 `supplementCall()`。\n\n![图片](image.png)\n');
  await writeFile(path.join(extra,'image.png'),'fixture image');
  const result=await prepareReview(primary,{supplements:[supplement]});
  assert.equal(result.input.reviewedSources,2);
  assert.equal(new Set(result.documents.map(doc=>doc.id)).size,2);
  assert.equal(result.sourceIntegrity.items.length,2);
  assert.ok(result.documents.some(doc=>doc.supplemental && doc.contentMarkdown.includes('supplementCall')));
  assert.equal(result.visualReviewPlan.images[0].localPath,await realpath(path.join(extra,'image.png')));
  assert.equal(result.visualReviewPlan.images[0].unavailableReason,undefined);
  assert.equal(result.preflightCandidates.some(item=>item.type==='broken-relative-link'),false);
  const scope=buildReviewScope({reviewScope:'feature',reviewDocuments:['guide']},
    result.documents.map((doc,index)=>({...doc,canonicalUrl:index===0?'https://developer.huawei.com/consumer/cn/doc/guide':null})),
    [{id:'guide',url:'https://developer.huawei.com/consumer/cn/doc/guide',title:'官网资料'}]);
  assert.equal(scope.documents.length,2);
  assert.equal(scope.documents[1].roleLabel,'补充资料');
  assert.equal(scope.missing,0);
  const duplicate=await prepareReview(primary,{supplements:[source]});
  assert.equal(duplicate.input.reviewedSources,1);
});
