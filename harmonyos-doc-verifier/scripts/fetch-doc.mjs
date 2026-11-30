#!/usr/bin/env node

import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseMarkdown } from './lib/document-parser.mjs'
import { validateOfficialPageUrl } from './lib/official-url.mjs'

const indexUrl = 'https://developer.huawei.com/config/llms.txt'
const host = 'https://developer.huawei.com'
const markdownTypes = new Set(['text/markdown', 'text/plain'])
const markdownMapping = JSON.parse(await readFile(new URL('../capabilities/official-markdown-urls.json', import.meta.url), 'utf8'))
const maxBytes = 8 * 1024 * 1024

function documentUrl(rawUrl) {
  const url = new URL(validateOfficialPageUrl(rawUrl))
  url.pathname = url.pathname.replace(/\/+$/, '')
  if (!/^\/consumer\/[a-z-]+\/doc\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9._~-]+(?:\/[a-zA-Z0-9._~-]+)*$/.test(url.pathname)) {
    throw new Error('请提供具体的华为开发者官网文档 URL 或官方 Markdown 原文 URL')
  }
  return url
}

function documentKey(url) {
  const parts = url.pathname.split('/')
  return parts[2] + ':' + parts.at(-1).replace(/\.md$/, '')
}

function withoutMarkdownSuffix(url) {
  const page = new URL(url)
  page.pathname = page.pathname.replace(/\.md$/, '')
  return page.href
}

function linksFromIndex(body) {
  return Array.from(body.matchAll(/\]\((https:\/\/[^)\s]+)\)/g), (match) => match[1])
}

class SourceUnavailable extends Error {}

async function responseBytes(response) {
  const chunks = []
  let size = 0
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength
    if (size > maxBytes) throw new Error('官网响应超出 8 MiB 上限')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}

async function readOfficialText(rawUrl, fetchImpl, accept, expectedDocument = null) {
  let url = validateOfficialPageUrl(rawUrl)
  const signal = AbortSignal.timeout(15_000)
  for (let step = 0; step <= 4; step++) {
    if (expectedDocument && documentKey(documentUrl(url)) !== expectedDocument) {
      throw new Error('官方 Markdown 地址指向不同语言或文档 ID：' + url)
    }
    const response = await fetchImpl(url, {
      headers: { Accept: accept, 'User-Agent': 'HarmonyOS-Doc-Review/1.0' }, redirect: 'manual', signal,
    })
    if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.has('location')) {
      await response.body?.cancel()
      url = validateOfficialPageUrl(new URL(response.headers.get('location'), url).href)
      continue
    }
    const media = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    if (response.status !== 200 || !markdownTypes.has(media)) {
      await response.body?.cancel()
      const message = '官网文本请求失败：HTTP ' + response.status + '，类型 ' + (media || '未知') + '，地址 ' + url
      if ([404, 410].includes(response.status) || response.status === 200) throw new SourceUnavailable(message)
      throw new Error(message)
    }
    const bytes = await responseBytes(response)
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    if (!text.trim() || /^\s*<(?:!doctype|html|head|body)\b/i.test(text)) {
      throw new SourceUnavailable('官网响应没有可用的 Markdown 正文：' + url)
    }
    return { url, media, bytes, text }
  }
  throw new Error('官网文本重定向超过上限')
}

async function readIndex(fetchImpl) {
  const root = await readOfficialText(indexUrl, fetchImpl, 'text/plain')
  const children = [...new Set(linksFromIndex(root.text).filter((url) =>
    /^https:\/\/developer\.huawei\.com\/consumer\/[a-z-]+\/llms\/docs-[a-z0-9-]+\.txt$/i.test(url)))].slice(0, 50)
  if (!children.length) throw new Error('华为 llms.txt 一级索引未列出二级索引')
  const entries = new Map()
  const failures = []
  let cursor = 0
  await Promise.all(Array.from({ length: Math.min(6, children.length) }, async () => {
    while (cursor < children.length) {
      const child = children[cursor++]
      try {
        const index = await readOfficialText(child, fetchImpl, 'text/plain')
        for (const link of linksFromIndex(index.text)) {
          if (!link.startsWith(host + '/') || !/\.md(?:[#?]|$)/.test(link)) continue
          let url
          try { url = documentUrl(link) } catch { continue }
          if (!url.pathname.endsWith('.md')) continue
          const key = documentKey(url)
          if (!entries.has(key)) entries.set(key, new Set())
          entries.get(key).add(url.href)
        }
      } catch (error) {
        failures.push(child + '：' + error.message)
      }
    }
  }))
  return { entries, failures }
}

const indexCache = new WeakMap()
function cachedIndex(fetchImpl) {
  if (!indexCache.has(fetchImpl)) {
    const pending = readIndex(fetchImpl).catch((error) => {
      indexCache.delete(fetchImpl)
      throw error
    })
    indexCache.set(fetchImpl, pending)
  }
  return indexCache.get(fetchImpl)
}

async function selectMarkdown(source, fetchImpl) {
  const key = documentKey(source)
  const read = (url) => readOfficialText(url, fetchImpl, 'text/markdown, text/plain;q=0.9', key)
  if (source.pathname.endsWith('.md')) return read(source.href)

  const tried = new Set()
  const direct = new URL(source)
  direct.pathname += '.md'
  const registered = markdownMapping[source.pathname]
  let lastError
  for (const candidate of new Set([registered && new URL(registered, host).href, direct.href].filter(Boolean))) {
    tried.add(candidate)
    try { return await read(candidate) }
    catch (error) {
      if (!(error instanceof SourceUnavailable)) throw error
      lastError = error
    }
  }
  const index = await cachedIndex(fetchImpl)
  const candidates = [...(index.entries.get(key) ?? [])]
  if (candidates.length > 1) {
    throw new Error('官方索引存在多个同语言、同 ID 的 Markdown 地址，请提供「查看原文」链接：' + candidates.join('、'))
  }
  if (candidates.length === 1 && !tried.has(candidates[0])) return read(candidates[0])
  const partial = index.failures.length ? '；' + index.failures.length + ' 个二级索引读取失败' : ''
  throw new Error('未能定位可用的官方 Markdown 原文，请提供「查看原文」链接：' + source.href + partial +
    (lastError ? '；' + lastError.message : ''))
}

export async function fetchMarkdownDocument(rawUrl, { fetchImpl = globalThis.fetch } = {}) {
  const source = documentUrl(rawUrl)
  const body = await selectMarkdown(source, fetchImpl)
  if (!documentUrl(body.url).pathname.endsWith('.md')) throw new Error('官网返回的正文地址不再是 Markdown URL：' + body.url)
  const canonicalUrl = withoutMarkdownSuffix(body.url)
  const parsed = parseMarkdown(body.text, { baseUrl: body.url })
  if (!parsed.title || !parsed.contentText || parsed.contentText === parsed.title) {
    throw new Error('官方 Markdown 缺少文档标题或正文：' + body.url)
  }
  const warnings = parsed.contentText.length < 500 ? ['content_too_short'] : []
  return {
    ...parsed,
    status: warnings.length ? 'review_required' : 'fetched',
    retrievalMethod: 'huawei_official_markdown',
    pageUrl: withoutMarkdownSuffix(source),
    canonicalUrl,
    markdownUrl: body.url,
    retrievedAt: new Date().toISOString(),
    contentType: body.media,
    documentId: canonicalUrl.split('?')[0].split('/').at(-1),
    language: source.pathname.split('/')[2],
    catalogName: new URL(canonicalUrl).pathname.split('/')[4],
    updatedDate: null,
    displayUpdateTime: null,
    textCharacters: parsed.contentText.length,
    warnings,
    contentMarkdown: body.text,
    contentSha256: createHash('sha256').update(body.bytes).digest('hex'),
  }
}

async function main() {
  const [url, option, output, ...rest] = process.argv.slice(2)
  if (!url || (option !== undefined && (option !== '--output' || !output)) || rest.length) {
    throw new Error('用法: node fetch-doc.mjs <官网文档 URL 或 Markdown URL> [--output <result.json>]')
  }
  const result = await fetchMarkdownDocument(url)
  const json = JSON.stringify(result, null, 2) + '\n'
  if (output) {
    await mkdir(dirname(output), { recursive: true })
    await writeFile(output, json, 'utf8')
    process.stdout.write(JSON.stringify({ status: result.status, output }) + '\n')
  } else process.stdout.write(json)
  if (result.warnings.length) process.exitCode = 1
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    process.stderr.write(JSON.stringify({ status: 'error', code: 'official_markdown_fetch_failed', error: error.message }, null, 2) + '\n')
    process.exitCode = 2
  })
}
