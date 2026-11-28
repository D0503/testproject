import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fetchOfficialBatch } from '../engine/scripts/lib/fetch-official.mjs';

const execute = promisify(execFile);
test('Markdown备用通道的哈希对应最终保存的正文，冻结校验通过', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'fetch-hash-test-'));
  try {
    const mock = path.join(root, 'mock.mjs');
    const output = path.join(root, 'result.json');
    await writeFile(mock, `globalThis.fetch = async (url) => {
      const markdown = '# 标题\\r\\n\\r\\n' + '正文  含多余空格\\r\\n'.repeat(80);
      const response = new Response(String(url).endsWith('.md') ? markdown : JSON.stringify({code: '92531031'}),
        {headers: {'content-type': String(url).endsWith('.md') ? 'text/markdown' : 'application/json'}});
      Object.defineProperty(response, 'url', {value: String(url)});
      return response;
    };`);
    const url = 'https://developer.huawei.com/consumer/cn/doc/doccenter-capabilities/float-view-guide';
    await execute(process.execPath, ['--import', mock, 'engine/scripts/fetch-doc.mjs', url, '--output', output]);
    const payload = JSON.parse(await readFile(output, 'utf8'));
    assert.equal(payload.retrievalMethod, 'huawei_markdown_alternate');
    assert.equal(payload.sourceCapture.responses.length, 2);
    assert.equal(payload.sourceCapture.responses[0].body, JSON.stringify({code: '92531031'}));
    assert.match(payload.sourceCapture.responses[1].body, /\r\n/);
    assert.equal(payload.contentSha256, createHash('sha256').update(payload.contentMarkdown).digest('hex'));
    const [result] = await fetchOfficialBatch([{officialUrl: url}], {fetcher: async () => ({...payload, ok: true})});
    assert.equal(result.ok, true);
  } finally { await rm(root, {recursive: true, force: true}); }
});
test('冻结校验保留哈希不匹配的具体信息', async () => {
  const [result] = await fetchOfficialBatch([{officialUrl: 'https://developer.huawei.com/test'}], {
    fetcher: async () => ({ok: true, contentMarkdown: 'body', contentSha256: 'incorrect'}),
  });
  assert.equal(result.ok, false);
  assert.match(result.detail, /SHA-256 不匹配.*声明 incorrect.*实际/);
});
