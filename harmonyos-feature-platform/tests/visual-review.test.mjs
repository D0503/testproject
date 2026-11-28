import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseHtml } from '../engine/scripts/lib/document-parser.mjs';
import { captureSnapshotMedia } from '../engine/scripts/lib/snapshot-media.mjs';
import {png} from './png-fixture.mjs';
import { checkPreflightDispositions } from '../engine/scripts/lib/review-preflight-checks.mjs';

test('保留链接内图片、懒加载图片及尺寸表行列', () => {
 const parsed = parseHtml('<p>自由定义比例</p><table><tr><th>最小高度</th><th>最大高度</th></tr><tr><td><p>窗口宽度*75%</p></td><td>窗口宽度*75%</td></tr></table><a href="/large"><img data-src="/diagram.png" alt="四种组合"></a>', {baseUrl:'https://developer.huawei.com/doc'});
 assert.equal(parsed.images.length, 1);
 assert.equal(parsed.images[0].url, 'https://developer.huawei.com/diagram.png');
 assert.match(parsed.contentMarkdown, /\| 窗口宽度\*75% \| 窗口宽度\*75% \|/);
 assert.equal(parsed.mediaIntegrity.unresolvedImages, 0);
});
test('媒体冻结保留来源、哈希及本地引用，禁止非官方域', async () => {
 const root = await mkdtemp(join(tmpdir(),'visual-test-'));
 try {
 let calls = 0;
 const result = await captureSnapshotMedia('![图](<https://contentcenter-vali-drcn.dbankcdn.cn/a.png>)\n![外部](https://example.com/a.png)', root, async () => { calls++; return new Response(png(), {headers:{'content-type':'image/png'}}); });
 assert.equal(calls,1); assert.equal(result.media[0].status,'captured');
 assert.match(result.markdown,/media\/[a-f0-9]+\.png/);
 assert.deepEqual(await readFile(join(root,result.media[0].localPath)),png());
 assert.equal(result.media[1].status,'unavailable');
 } finally {await rm(root,{recursive:true,force:true});}
});
test('图文核对不可无视觉观察即通过，无法读图须关联待核', () => {
 const preflight={preflightCandidates:[{id:'PRE-001',type:'image-text-consistency',details:{imageUrl:'media/a.png'}}]};
 const record={id:'PRE-001',status:'excluded',reason:'图文一致'};
 assert.ok(checkPreflightDispositions({preflightChecks:[record]},preflight).errors.length);
 record.visualEvidence={imageUrl:'media/a.png',observation:'图示有宽矮与窄高组合，正文允许自由比例；表中高度基准须另行澄清'};
 assert.deepEqual(checkPreflightDispositions({preflightChecks:[record]},preflight).errors,[]);
 assert.deepEqual(checkPreflightDispositions({pendingVerifications:[{id:'PV-1'}],preflightChecks:[{id:'PRE-001',status:'pending',reason:'图片读取失败',pendingRefs:['PV-1']}]},preflight).errors,[]);
});

test('无法解析图片地址时显式记录转换损失', () => {
 const result = parseHtml('<img alt="缺图">', {baseUrl:'https://developer.huawei.com/doc'});
 assert.equal(result.images.length,0);
 assert.equal(result.mediaIntegrity.unresolvedImages,1);
});

test('闪控窗高度歧义仍提示，配图进入章节计划而非逐图强制候选', async () => {
 const { writeFile } = await import('node:fs/promises');
 const { prepareReview } = await import('../engine/scripts/prepare-review.mjs');
 const root = await mkdtemp(join(tmpdir(),'visual-formula-'));
 try {
 const file = join(root,'design.md');
 await writeFile(file, '# 尺寸\n自由定义大小与比例\n\n| 设备 | 最小高度 | 最大高度 |\n| --- | --- | --- |\n| 手机 | 窗口宽度*75% | 窗口宽度*75% |\n\n![四种组合](https://example.com/diagram.png)');
 const result = await prepareReview(file);
 assert.equal(result.preflightCandidates.filter(c => c.type === 'dimension-formula-reference').length, 1);
 assert.equal(result.preflightCandidates.filter(c => c.type === 'image-text-consistency').length, 0);
 assert.equal(result.visualReviewPlan.uniqueImages, 1);
 assert.equal(result.visualReviewPlan.groups.length, 1);
 } finally { await rm(root,{recursive:true,force:true}); }
});

test('跨文档同内容图片只解读一次，保留不同章节的上下文位置', async () => {
 const { writeFile, mkdir } = await import('node:fs/promises');
 const { buildVisualReviewPlan } = await import('../engine/scripts/lib/review-visual-plan.mjs');
 const { parseMarkdown } = await import('../engine/scripts/lib/document-parser.mjs');
 const root = await mkdtemp(join(tmpdir(),'visual-plan-'));
 try {
 await mkdir(join(root,'media'));
 await writeFile(join(root,'media/a.png'),'same-image');
 await writeFile(join(root,'media/b.png'),'same-image');
 const docs=[
  {sourcePath:join(root,'a.md'),...parseMarkdown('# 模板\n![状态](media/a.png)\n# 尺寸\n![组合](media/a.png)')},
  {sourcePath:join(root,'b.md'),...parseMarkdown('# 示例\n![状态](media/b.png)')},
 ];
 const plan=await buildVisualReviewPlan(docs,root);
 assert.equal(plan.occurrences,3);
 assert.equal(plan.uniqueImages,1);
 assert.equal(plan.groups.length,3);
 assert.equal(plan.images[0].occurrences.length,3);
 assert.deepEqual(plan.groups.map(g=>g.imageIds),[['IMG-1'],['IMG-1'],['IMG-1']]);
 } finally {await rm(root,{recursive:true,force:true});}
});

test('章节计划保留缺失图片，禁止读取资料目录外的图片', async () => {
 const { buildVisualReviewPlan } = await import('../engine/scripts/lib/review-visual-plan.mjs');
 const root=await mkdtemp(join(tmpdir(),'visual-plan-missing-'));
 try {
 const plan=await buildVisualReviewPlan([{sourcePath:join(root,'doc.md'),images:[{url:'media/missing.png',line:2,alt:''}]}],root);
 assert.equal(plan.images.length,1);
 assert.ok(plan.images[0].unavailableReason);
 } finally {await rm(root,{recursive:true,force:true});}
});
