import { createHash } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fetchMarkdownDocument } from "../fetch-doc.mjs"

function digest(value) {
  return createHash("sha256").update(value, "utf8").digest("hex")
}

export async function fetchOfficialDocument(url) {
  const result = await fetchMarkdownDocument(url)
  return {
    ok: true,
    contentSha256: result.contentSha256,
    contentMarkdown: result.contentMarkdown,
    title: result.title,
    updatedDate: result.updatedDate,
    fetchedAt: result.retrievedAt,
    markdownUrl: result.markdownUrl,
    retrievalMethod: result.retrievalMethod,
    warnings: result.warnings,
  }
}

// workDirectory 必须是本轮专用临时目录；失败不缓存，缓存损坏重新抓取。
export async function fetchOfficialBatch(entries, { concurrency = 4, workDirectory, fetcher = fetchOfficialDocument } = {}) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) throw new Error('concurrency 必须为 1 到 8')
  const urls = [...new Set(entries.map(e => e.officialUrl))]
  const results = new Map()
  const valid = (item) => item?.ok && typeof item.contentMarkdown === "string"
    && digest(item.contentMarkdown) === item.contentSha256
    && (fetcher !== fetchOfficialDocument || (item.retrievalMethod === "huawei_official_markdown" && item.markdownUrl))
  let cursor = 0
  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, async () => {
    while (cursor < urls.length) {
      const url = urls[cursor++]
      const cache = workDirectory ? join(workDirectory, 'pages', `${digest(url)}.json`) : null
      let result
      if (cache) {
        try {
          const saved = JSON.parse(await readFile(cache, 'utf8'))
          if (saved.url === url && valid(saved)) result = saved
        } catch { /* cache miss */ }
      }
      if (!result) {
        try { result = await fetcher(url) } catch (error) { result = { ok: false, detail: error.message } }
        if (valid(result)) {
          result = { ...result, url, fetchedAt: result.fetchedAt ?? new Date().toISOString() }
          if (cache) { await mkdir(dirname(cache), { recursive: true }); await writeFile(cache, JSON.stringify(result)) }
        } else result = { ok: false, detail: result.detail ?? '正文或哈希无效' }
      }
      results.set(url, result)
    }
  }))
  return entries.map(entry => ({ ...entry, ...results.get(entry.officialUrl) }))
}

export async function writeFrozenSnapshot(outputDirectory, pages) {
  const snapshotsDirectory = join(outputDirectory, "snapshots")
  await mkdir(snapshotsDirectory, { recursive: true })
  const snapshots = []
  for (const page of pages) {
    const bodyPath = join(snapshotsDirectory, `${page.snapshotId}.md`)
    await writeFile(bodyPath, page.contentMarkdown, "utf8")
    snapshots.push({
      snapshotId: page.snapshotId,
      officialUrl: page.officialUrl,
      ...(page.markdownUrl ? { markdownUrl: page.markdownUrl, retrievalMethod: page.retrievalMethod } : {}),
      contentSha256: page.contentSha256,
      title: page.title,
      updatedDate: page.updatedDate,
      fetchedAt: page.fetchedAt ?? null,
    })
  }
  const frozen = { frozenAt: new Date().toISOString(), snapshots }
  await writeFile(join(outputDirectory, "frozen.json"), `${JSON.stringify(frozen, null, 2)}\n`, "utf8")
  return frozen
}

export async function readFrozenSnapshot(frozenDirectory) {
  const frozen = JSON.parse(await readFile(join(frozenDirectory, "frozen.json"), "utf8"))
  const bodies = new Map()
  for (const snapshot of frozen.snapshots) {
    bodies.set(snapshot.snapshotId, await readFile(join(frozenDirectory, "snapshots", `${snapshot.snapshotId}.md`), "utf8"))
  }
  return { frozen, bodies }
}
