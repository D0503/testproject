import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fetchMarkdownDocument } from '../scripts/fetch-doc.mjs'
import { discoverCapabilities, loadCapability } from '../scripts/lib/capability-tools.mjs'
import { fetchOfficialBatch, writeFrozenSnapshot } from '../scripts/lib/fetch-official.mjs'
import { prepareReview } from '../scripts/prepare-review.mjs'
import { snapshotOfficialUrl } from '../scripts/snapshot-url.mjs'

const skill = new URL('../', import.meta.url)
const map = JSON.parse(await readFile(new URL('capabilities/official-markdown-urls.json', skill), 'utf8'))
const host = 'https://developer.huawei.com'
const oldPage = host + '/consumer/cn/doc/best-practices/bpta-easygo-parallel'
const markdownUrl = host + '/consumer/cn/doc/doccenter-multi-device/bpta-easygo-parallel.md'
const unknown = host + '/consumer/cn/doc/harmonyos-guides/sample-topic'
const indexed = host + '/consumer/cn/doc/doccenter-capabilities/sample-topic.md'
const rootIndex = host + '/config/llms.txt'
const childIndex = host + '/consumer/cn/llms/docs-capabilities.txt'
const raw = '\uFEFF# 测试正文\r\n\r\n预期结果。\r\n\r\n[同源代码](./example.md)\r\n\r\n![设备画面](./diagram.png)\r\n'
const hash = createHash('sha256').update(raw).digest('hex')
const seen = []
const markdown = () => new Response(Buffer.from(raw), { headers: { 'content-type': 'text/markdown; charset=utf-8' } })
const index = (label, url) => new Response('[' + label + '](' + url + ')', { headers: { 'content-type': 'text/plain' } })
const fake = async (url, options) => {
  seen.push(url)
  assert.equal(options.redirect, 'manual')
  assert.equal(options.body, undefined)
  if ([markdownUrl, indexed].includes(url)) return markdown()
  if (url === rootIndex) return index('指南', childIndex)
  if (url === childIndex) return index('匹配正文', indexed)
  return new Response('', { status: 404 })
}

for (const [original, mapped] of Object.entries(map)) {
  assert(original.startsWith('/consumer/') && mapped.startsWith('/consumer/'))
  assert.equal(mapped.split('/')[2], original.split('/')[2])
  assert.equal(mapped.split('/').at(-1), original.split('/').at(-1) + '.md')
}
const registry = await discoverCapabilities(new URL('../', import.meta.url).pathname)
const easygo = await loadCapability(new URL('../', import.meta.url).pathname, registry.features.find((item) => item.id === 'easygo-parallel').id)
const registeredPage = easygo.scenariosData.entryPoints.find((entry) => entry.snapshotId === 'easygo-guide').officialUrl
assert.equal(registeredPage + '.md', markdownUrl)
const fetched = await fetchMarkdownDocument(oldPage, { fetchImpl: fake })
assert.deepEqual(seen, [markdownUrl])
assert.equal(fetched.markdownUrl, markdownUrl)
assert.equal(fetched.pageUrl, oldPage)
assert.equal(fetched.contentMarkdown, raw)
assert.equal(fetched.contentSha256, hash)
assert.equal(fetched.links[0].url, new URL('./example.md', markdownUrl).href)
assert.equal(fetched.images[0].url, new URL('./diagram.png', markdownUrl).href)
assert.equal(fetched.sections[0].lineStart, 1)
assert.equal((await fetchMarkdownDocument(registeredPage, { fetchImpl: fake })).contentSha256, hash)
assert.equal((await fetchMarkdownDocument(markdownUrl, { fetchImpl: fake })).contentSha256, hash)
assert.equal((await fetchMarkdownDocument(unknown, { fetchImpl: fake })).markdownUrl, indexed)

await assert.rejects(fetchMarkdownDocument(markdownUrl, { fetchImpl: async () =>
  new Response('<html><body>错误页面</body></html>', { headers: { 'content-type': 'text/markdown' } }),
}), /没有可用的 Markdown/)
await assert.rejects(fetchMarkdownDocument(markdownUrl, { fetchImpl: async () =>
  new Response(null, { status: 302, headers: { location: 'https://example.org/other.md' } }),
}), /官方页面 URL/)
await assert.rejects(fetchMarkdownDocument(markdownUrl, { fetchImpl: async () =>
  new Response(null, { status: 302, headers: { location: indexed } }),
}), /不同语言或文档 ID/)
await assert.rejects(fetchMarkdownDocument(unknown, { fetchImpl: async (url) => {
  if (url === rootIndex) return index('目录', childIndex)
  if (url === childIndex) return new Response(
    '[候选一](' + indexed + ')\n[候选二](' + host + '/consumer/cn/doc/doccenter-getting-started/sample-topic.md)',
    { headers: { 'content-type': 'text/plain' } },
  )
  return new Response('', { status: 404 })
} }), /多个同语言、同 ID/)

const work = await mkdtemp(join(tmpdir(), 'official-markdown-tests-'))
try {
  const { outputDirectory } = await snapshotOfficialUrl(oldPage, {
    fetcher: (url) => fetchMarkdownDocument(url, { fetchImpl: fake }),
    includeLinkedPages: false,
    outputDirectory: join(work, 'review'),
  })
  const manifestPath = join(outputDirectory, 'source-manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const newGenerator = 'harmonyos-doc-verifier/scripts/snapshot-url.mjs'
  assert.equal(manifest.generatedBy, newGenerator)
  await writeFile(join(outputDirectory, 'notes.txt'), 'user notes')
  await snapshotOfficialUrl(oldPage, {
    fetcher: (url) => fetchMarkdownDocument(url, { fetchImpl: fake }),
    includeLinkedPages: false,
    outputDirectory,
  })
  assert.equal(JSON.parse(await readFile(manifestPath, 'utf8')).generatedBy, newGenerator)
  assert.equal(await readFile(join(outputDirectory, 'notes.txt'), 'utf8'), 'user notes')
  const entry = manifest.snapshots[0]
  assert.equal(entry.requestedUrl, oldPage)
  assert.equal(entry.markdownUrl, markdownUrl)
  assert.equal(entry.sha256, hash)
  assert.equal(await readFile(join(outputDirectory, entry.localPath), 'utf8'), raw)
  const review = await prepareReview(outputDirectory)
  assert.equal(review.sourceIntegrity.status, 'verified')
  assert.equal(review.documents[0].markdownUrl, markdownUrl)
  assert(!review.preflightCandidates.some(item => item.type === 'broken-relative-link'))

  const frozenPath = join(work, 'frozen')
  const frozen = await writeFrozenSnapshot(frozenPath, [{
    ...fetched, snapshotId: 'test', officialUrl: oldPage, fetchedAt: fetched.retrievedAt,
  }])
  assert.equal(frozen.snapshots[0].markdownUrl, markdownUrl)
  assert.equal(frozen.snapshots[0].contentSha256, hash)
  assert.equal(await readFile(join(frozenPath, 'snapshots/test.md'), 'utf8'), raw)
  assert.equal((await prepareReview(frozenPath)).documents[0].markdownUrl, markdownUrl)

  const previousFetch = globalThis.fetch
  try {
    globalThis.fetch = fake
    const cache = join(work, 'pages')
    await mkdir(cache)
    const legacy = '已转换的 HTML'
    await writeFile(join(cache, createHash('sha256').update(oldPage).digest('hex') + '.json'),
      JSON.stringify({ ok: true, url: oldPage, contentMarkdown: legacy, contentSha256: createHash('sha256').update(legacy).digest('hex') }))
    const [newPage] = await fetchOfficialBatch([{ officialUrl: oldPage }], { workDirectory: work })
    assert.equal(newPage.contentSha256, hash)
    assert.equal(newPage.retrievalMethod, 'huawei_official_markdown')
  } finally {
    globalThis.fetch = previousFetch
  }
} finally {
  await rm(work, { recursive: true, force: true })
}
console.log('ok - official URL mapping, Markdown links, byte-preserving snapshots, rejected HTML and stale cache')
