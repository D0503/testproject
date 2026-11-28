import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, dirname} from 'node:path';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {validateSourceCapture} from '../engine/scripts/lib/source-capture.mjs';
import {snapshotOfficialUrl} from '../engine/scripts/snapshot-url.mjs';
import {prepareReview} from '../engine/scripts/prepare-review.mjs';
import {writeFrozenSnapshot, readFrozenSnapshot} from '../engine/scripts/lib/fetch-official.mjs';
import {checkPreflightDispositions} from '../engine/scripts/lib/review-preflight-checks.mjs';

const execute = promisify(execFile);
const hash = text => createHash('sha256').update(text).digest('hex');
const url = 'https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/test-guide';
const capturedAt = '2026-11-12T00:00:00Z';

test('正文接口与静态页面保存转换前文本、HTML和哈希，损坏JSON也保留响应', async t => {
  const root = await mkdtemp(join(tmpdir(), 'raw-fetch-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const html = '<h1>标题</h1><p>' + '正文'.repeat(400) + '</p><pre><code>a &lt; b</code></pre>';
  for (const kind of ['live', 'static', 'invalid']) {
    const file = join(root, kind + '.json'), mock = join(root, kind + '.mjs');
    const body = kind === 'live' ? JSON.stringify({code: '0', value: {status: '4', content: {content: html}}}) : kind === 'invalid' ? '{invalid json' : html;
    await writeFile(mock, `globalThis.fetch = async url => {const r = new Response(${JSON.stringify(body)}, {headers:{'content-type':${JSON.stringify(kind === 'static' ? 'text/html' : 'application/json')}}}); Object.defineProperty(r,'url',{value:String(url)}); return r;};`);
    const call = execute(process.execPath, ['--import', mock, 'engine/scripts/fetch-doc.mjs', kind === 'static' ? 'https://developer.huawei.com/test-page' : url, '--output', file]);
    if (kind === 'invalid') {
      await assert.rejects(call);
      const failure = JSON.parse(await readFile(file + '.failure.json', 'utf8'));
      assert.equal(failure.sourceCapture.responses[0].body, body);
      continue;
    }
    await call;
    const result = JSON.parse(await readFile(file, 'utf8'));
    validateSourceCapture(result.sourceCapture);
    assert.equal(result.sourceCapture.responses[0].body, body);
    assert.equal(result.sourceCapture.responses[0].sha256, hash(body));
    if (kind === 'live') assert.equal(result.sourceCapture.documentHtml.body, html);
    if (kind === 'live') {
      const feature = JSON.parse(await readFile('engine/capabilities/float-view/scenarios.json', 'utf8'));
      const snapshotId = feature.entryPoints[0].snapshotId;
      const frozenDirectory = join(root, 'cli-frozen');
      await execute(process.execPath, ['engine/scripts/freeze-snapshot.mjs', '--feature', 'float-view', '--sources', snapshotId, '--output', frozenDirectory],
        {env: {...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --import=${mock}`}});
      const frozen = await readFrozenSnapshot(frozenDirectory);
      assert.ok(frozen.frozen.snapshots[0].sourceCapturePath);
      const source = JSON.parse(await readFile(join(frozenDirectory, frozen.frozen.snapshots[0].sourceCapturePath), 'utf8'));
      assert.equal(source.documentHtml.body, html);
    }
  }
  const invalidMock = join(root, 'invalid.mjs');
  const failed = await execute(process.execPath, ['--input-type=module', '-e',
    `import {fetchOfficialDocument} from './engine/scripts/lib/fetch-official.mjs'; process.stdout.write(JSON.stringify(await fetchOfficialDocument(${JSON.stringify(url)})));`],
    {env: {...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --import=${invalidMock}`}});
  const failure = JSON.parse(failed.stdout);
  assert.equal(failure.ok, false);
  t.after(() => rm(dirname(failure.rawResponsePath), {recursive: true, force: true}));
  const preserved = await readFile(failure.rawResponsePath, 'utf8');
  assert.equal(hash(preserved), failure.rawResponseSha256);
  assert.equal(JSON.parse(preserved).sourceCapture.responses[0].body, '{invalid json');
});

test('快照保留原始响应引用，篡改抓取证据会使预检完整性失败', async t => {
  const root = await mkdtemp(join(tmpdir(), 'raw-snapshot-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const capture = {version: '1.0', responses: [{url, body: '<h1>原文</h1>', sha256: hash('<h1>原文</h1>'), capturedAt}]};
  const snapshot = await snapshotOfficialUrl(url, {outputDirectory: join(root, 'snapshot'), includeLinkedPages: false,
    fetcher: async () => ({canonicalUrl: url, contentMarkdown: '# 标题\n\n正文', contentText: '正文', sourceCapture: capture, retrievedAt: capturedAt})});
  const good = await prepareReview(snapshot.outputDirectory);
  assert.equal(good.sourceIntegrity.status, 'verified');
  assert.equal(good.documents[0].sourceCaptureRef.available, true);
  const evidence = join(snapshot.outputDirectory, snapshot.manifest.snapshots[0].fetchEvidencePath);
  await writeFile(evidence, '{}');
  const bad = await prepareReview(snapshot.outputDirectory);
  assert.equal(bad.sourceIntegrity.status, 'failed');
  assert.ok(bad.sourceIntegrity.errors.some(message => /抓取证据 SHA-256/.test(message)));
  await writeFrozenSnapshot(join(root, 'frozen'), [{snapshotId: 'A', officialUrl: url, contentMarkdown: '# 标题', sourceCapture: capture}]);
  await readFrozenSnapshot(join(root, 'frozen'));
  await writeFile(join(root, 'frozen/snapshots/A.md'), '# modified');
  await assert.rejects(readFrozenSnapshot(join(root, 'frozen')), /冻结正文 SHA-256/);
  await writeFile(join(root, 'frozen/snapshots/A.md'), '# 标题');
  await writeFile(join(root, 'frozen/snapshots/A.source.json'), '{}');
  await assert.rejects(readFrozenSnapshot(join(root, 'frozen')), /原始响应 SHA-256/);
  assert.throws(() => validateSourceCapture({...capture, responses: [{...capture.responses[0], body: 'modified'}]}), /不匹配/);
});

test('占位符触发原文复核，伪影无证据不能排除，未核对须保留待核', async t => {
  const root = await mkdtemp(join(tmpdir(), 'artifact-review-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const file = join(root, 'guide.md');
  await writeFile(file, '# 指南\n\nDOCREVIEWCODEBLOCK0');
  const prepared = await prepareReview(file);
  const candidate = prepared.preflightCandidates.find(item => item.type === 'conversion-artifact');
  assert.ok(candidate);
  const preflight = {...prepared, preflightCandidates: [candidate]};
  const check = (record, evidence = []) => checkPreflightDispositions({evidence, findings: [], pendingVerifications: [{id: 'PV-1'}], preflightChecks: [{id: candidate.id, reason: '具体依据', ...record}]}, preflight);
  assert.ok(check({status: 'excluded'}).errors.some(error => /sourceReview/.test(error)));
  assert.deepEqual(check({status: 'pending', pendingRefs: ['PV-1'], sourceReview: {result: 'unresolved', observation: '尚未取得原文'}}).errors, []);
  const review = {result: 'tool_artifact', observation: '原始 HTML 为完整代码，转换后为占位符', format: 'original_html', evidenceRefs: ['E1']};
  assert.ok(check({status: 'excluded', sourceReview: review}).errors.length);
  assert.deepEqual(check({status: 'excluded', sourceReview: review}, [{id: 'E1', type: 'official_guide', source: url, capturedAt, sha256: hash('html')}]).errors, []);
  assert.ok(check({status: 'confirmed', findingRefs: ['F1'], sourceReview: review}, [{id: 'E1', type: 'official_guide', source: url, capturedAt, sha256: hash('html')}]).errors.length);
});

test('失败响应与正常页面分目录保存，原始证据不会被同名页面覆盖', async t => {
  const root = await mkdtemp(join(tmpdir(), 'raw-failure-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const primary = url.replace('test-guide', 'failure-1');
  const snapshot = await snapshotOfficialUrl(primary, {outputDirectory: join(root, 'snapshot'), additionalUrls: [url], includeLinkedPages: false,
    fetcher: async requested => {
      if (requested === primary) return {canonicalUrl: primary, contentMarkdown: '# 正常页面', contentText: '正常页面'};
      throw Object.assign(new Error('invalid response'), {sourceCapture: {version: '1.0', responses: [{url, body: 'invalid', sha256: hash('invalid'), capturedAt}]}});
    }});
  const failure = snapshot.manifest.fetchFailures[0];
  assert.match(failure.rawResponsePath, /fetch-failures/);
  assert.notEqual(failure.rawResponsePath, snapshot.manifest.snapshots[0].fetchEvidencePath);
  const raw = await readFile(join(snapshot.outputDirectory, failure.rawResponsePath), 'utf8');
  assert.equal(hash(raw), failure.rawResponseSha256);
  assert.equal(JSON.parse(raw).responses[0].body, 'invalid');
});

test('同名不同格式文档具有独立且稳定的逐篇记录 ID', async t => {
  const root = await mkdtemp(join(tmpdir(), 'review-document-id-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  await writeFile(join(root, 'guide.md'), '# Markdown 指南');
  await writeFile(join(root, 'guide.txt'), '# 文本指南');
  const first = await prepareReview(root), resumed = await prepareReview(root);
  assert.equal(first.documents.length, 2);
  assert.equal(new Set(first.documents.map(doc => doc.id)).size, 2);
  assert.deepEqual(first.documents.map(doc => doc.id), resumed.documents.map(doc => doc.id));
});

test('转换资料的格式问题须先核原文，本地原始 Markdown 不强加网页取证', () => {
  const candidate = {id: 'PRE-F', type: 'code-formatting-anomaly', locations: [{source: '/guide.md'}]};
  const report = {findings: [{id: 'F1'}], pendingVerifications: [], preflightChecks: [{id: 'PRE-F', status: 'confirmed', reason: '原文存在格式问题', findingRefs: ['F1']}]};
  const preflight = {sourceReviewVersion: '1.0', preflightCandidates: [candidate],
    documents: [{sourcePath: '/guide.md', sourceFormat: 'markdown', retrievalMethod: 'manifest_snapshot'}]};
  assert.ok(checkPreflightDispositions(report, preflight).errors.some(error => /sourceReview/.test(error)));
  assert.deepEqual(checkPreflightDispositions(report, {...preflight,
    documents: [{sourcePath: '/guide.md', sourceFormat: 'markdown', retrievalMethod: 'local_file'}]}).errors, []);
});
