import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, readdir, rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {MAX_DOCUMENT_BYTES} from '../engine/scripts/lib/document-limits.mjs';
import {prepareReview} from '../engine/scripts/prepare-review.mjs';
import {checkReviewInputSize} from '../lib/review-input.mjs';
import {createUploadsService} from '../lib/services/uploads-service.mjs';
import {createStore} from '../lib/store.mjs';
import {checkRuntime} from '../lib/preflight.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(),'document-limit-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  return root;
}

test('上传服务和资料预检均接受恰好 1 MiB，超过一字节时拒绝且不保存文件', async t => {
  const root = await fixture(t), store = await createStore(root);
  const uploads = createUploadsService({store,dataRoot:root});
  const content = Buffer.alloc(MAX_DOCUMENT_BYTES,32);
  const saved = await uploads.save('boundary.txt',content);
  assert.equal(saved.size,MAX_DOCUMENT_BYTES);
  const file = path.join(root,'boundary.txt');
  await writeFile(file,content);
  await checkReviewInputSize(file);
  const prepared = await prepareReview(file);
  assert.equal(prepared.documents[0].bytes,MAX_DOCUMENT_BYTES);
  await assert.rejects(uploads.save('large.txt',Buffer.alloc(MAX_DOCUMENT_BYTES+1,65)), error => error.status === 413 && /1 MiB/.test(error.message));
  assert.equal(store.read().uploads.length,1);
  assert.deepEqual(await readdir(path.join(root,'uploads')),[saved.id]);
  await writeFile(file,Buffer.alloc(MAX_DOCUMENT_BYTES+1,65));
  await assert.rejects(checkReviewInputSize(file),/1 MiB/);
  await assert.rejects(prepareReview(file),/1048576/);
});

test('本地文档、普通目录、清单引用和历史上传均在执行预检时提示具体超限文件', async t => {
  const root = await fixture(t), plain = path.join(root,'plain'), snapshot = path.join(root,'snapshot');
  await mkdir(plain); await mkdir(path.join(snapshot,'snapshots'),{recursive:true});
  const large = path.join(plain,'large.md'), referenced = path.join(snapshot,'snapshots','large.md');
  await writeFile(large,Buffer.alloc(MAX_DOCUMENT_BYTES+1,65));
  await writeFile(referenced,Buffer.alloc(MAX_DOCUMENT_BYTES+1,65));
  await writeFile(path.join(snapshot,'source-manifest.json'),JSON.stringify({snapshots:[{localPath:'snapshots/large.md'}]}));
  const store = await createStore(path.join(root,'data'));
  const legacy = path.join(store.directory,'uploads','legacy');
  await writeFile(legacy,await readFile(large));
  const shared = {engineRoot:fileURLToPath(new URL('../engine',import.meta.url)),dataRoot:store.directory,
    settings:{backend:'OpenCode',model:'fixture/model'},resolveExecutable:async () => {throw new Error('fixture 无 CLI');},uploads:[{id:'legacy'}]};
  for (const source of [large,plain,snapshot]) {
    const result = await checkRuntime({...shared,task:{mode:'review',sourceType:'path',source}});
    const item = result.checks.find(check => check.name === '补充资料');
    assert.equal(item.status,'error');
    assert.match(item.message,/1 MiB/);
    assert.match(item.message,/large.md/);
  }
  const result = await checkRuntime({...shared,task:{mode:'review',sourceType:'upload',uploadId:'legacy'}});
  const item = result.checks.find(check => check.name === '上传资料');
  assert.equal(item.status,'error');assert.match(item.message,/1 MiB/);
});

test('目录按单文件而非总大小限制，不把图片等非审查文件计入限制', async t => {
  const root = await fixture(t);
  await writeFile(path.join(root,'one.md'),Buffer.alloc(MAX_DOCUMENT_BYTES,32));
  await writeFile(path.join(root,'two.txt'),Buffer.alloc(MAX_DOCUMENT_BYTES,32));
  await writeFile(path.join(root,'image.png'),Buffer.alloc(MAX_DOCUMENT_BYTES+1,0));
  await checkReviewInputSize(root);
});
