import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { writeFrozenSnapshot } from "../scripts/lib/fetch-official.mjs"
import { prepareReview } from "../scripts/prepare-review.mjs"
import { renderReport } from "../scripts/render-report.mjs"
import { DIMENSIONS, REVIEW_VERSION, validateReport } from "../scripts/validate-report.mjs"

const root = await mkdtemp(join(tmpdir(), "review-regressions-"))
const url = "https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/review-sample"
const digest = (text) => createHash("sha256").update(text).digest("hex")

try {
  const frozen = join(root, "frozen")
  const contentMarkdown = "# 快照正文\n\n支持 API 26。\n"
  const page = {
    snapshotId: "guide",
    officialUrl: url,
    fetchedAt: "2026-11-23T01:00:00.000Z",
    contentMarkdown,
    contentSha256: digest(contentMarkdown),
  }
  await writeFrozenSnapshot(frozen, [page])
  const snapshots = join(frozen, "snapshots")
  const bodyPath = join(snapshots, "guide.md")
  await writeFile(join(snapshots, "unlisted.md"), "# 不在索引中")
  const parent = await prepareReview(frozen)
  const child = await prepareReview(snapshots)
  assert.deepEqual(child.sourceIntegrity, parent.sourceIntegrity)
  assert.equal(child.sourceIntegrity.status, "verified")
  assert.equal(child.documents.length, 1)
  assert.equal(child.documents[0].sourceUrl, url)
  assert.equal(child.documents[0].capturedAt, page.fetchedAt)
  assert.equal(child.sourceIntegrity.items[0].expectedSha256, page.contentSha256)
  assert.equal(child.sourceIntegrity.items[0].hashMatches, true)
  await writeFile(bodyPath, contentMarkdown.replace("26", "25"))
  const changed = await prepareReview(snapshots)
  assert.equal(changed.sourceIntegrity.status, "failed")
  assert.equal(changed.sourceIntegrity.items[0].hashMatches, false)
  assert.deepEqual(changed.preflightCandidates, [])
  const cli = spawnSync(process.execPath, [
    fileURLToPath(new URL("../scripts/prepare-review.mjs", import.meta.url)), snapshots,
  ], { encoding: "utf8" })
  assert.equal(cli.status, 1)
  assert.equal(JSON.parse(cli.stdout).sourceIntegrity.status, "failed")
  await rm(bodyPath)
  assert.match((await prepareReview(frozen)).sourceIntegrity.errors.join(" "), /文件不存在/)
  await rm(join(frozen, "frozen.json"))
  assert.match((await prepareReview(snapshots)).sourceIntegrity.errors.join(" "), /缺少索引/)

  const html = join(root, "images.html")
  await writeFile(html, "<h1>旧 HTML 输入</h1>")
  await assert.rejects(() => prepareReview(html), /仅接受 Markdown 或 TXT/)
  const imagesPath = join(root, "images.md")
  await writeFile(imagesPath, "# 设备指南\n\n![连接顺序](./diagram.png)\n\n## 复用\n\n![同图](./diagram.png)\n")
  await writeFile(join(root, "diagram.png"), "")
  const visual = await prepareReview(imagesPath)
  assert.equal(visual.documents[0].lineBasis, "source")
  assert.deepEqual(visual.documents[0].images.map(({ alt, target, section, line }) => ({ alt, target, section, line })), [
    { alt: "连接顺序", target: "./diagram.png", section: "设备指南", line: 3 },
    { alt: "同图", target: "./diagram.png", section: "复用", line: 7 },
  ])
  assert(!visual.preflightCandidates.some((candidate) => candidate.type === "broken-relative-link"))
  const mixedDirectory = await prepareReview(root)
  assert(mixedDirectory.documents.some((item) => item.sourcePath === imagesPath))
  assert(!mixedDirectory.documents.some((item) => item.sourcePath === html))

  const md = join(root, "guide.md")
  const lines = ["", "", "# 指南", "## 示例", "", "", "~~~screen", "# 围栏内标题", "const n =  2", "~~~", "", "\x60\x60\x60sh", "# 安装依赖", "echo ok", "\x60\x60\x60", "", "## 下一节", "[未找到](./missing.md)"]
  await writeFile(md, lines.join("\r\n"))
  const review = await prepareReview(md)
  const doc = review.documents[0]
  assert.equal(doc.lineBasis, "source")
  assert.deepEqual(doc.sections.map(({ heading, lineStart }) => [heading, lineStart]), [["指南", 3], ["示例", 4], ["下一节", 17]])
  assert.deepEqual(doc.codeBlocks.map(({ language, startLine }) => [language, startLine]), [["screen", 7], ["sh", 12]])
  assert.equal(review.preflightCandidates.find(({ type }) => type === "code-formatting-anomaly").locations[0].line, 9)
  assert.equal(review.preflightCandidates.find(({ type }) => type === "broken-relative-link").locations[0].line, 18)
  assert(!review.preflightCandidates.some(({ type }) => type === "unlabeled-code-fence"))

  const claim = {
    id: "DOC-001",
    title: "接口返回值",
    dimension: "technical_correctness",
    status: "confirmed",
    severity: "Low",
    confidence: "certain",
    integrationAffecting: false,
    coreTechnicalClaim: true,
    claimScope: "external_technical",
    location: { source: md, section: "示例", line: 9, quote: "const n =  2" },
    claim: "API 26 的返回值",
    analysis: "与对应版本的接口参考比较",
    impact: "影响调用方处理结果",
    recommendation: "按接口参考修改示例",
    apiLevels: [26],
    evidenceRefs: ["EVID-001"],
  }
  const evidence = {
    id: "EVID-001", type: "official_api", source: url, locator: "返回值",
    claim: "API 25 的返回值", version: "API 25", apiLevels: [25],
    capturedAt: null, sha256: null,
  }
  const report = {
    reviewVersion: REVIEW_VERSION,
    mode: "document-review",
    input: review.input,
    sourceIntegrity: review.sourceIntegrity,
    verdict: { label: "合格但有提示", score: 95, summary: "离线回归样例" },
    integrationGate: "pass_with_warnings",
    dimensions: DIMENSIONS.map(([id, name, weight]) => ({ id, name, weight, score: 95, notes: "样例" })),
    findings: [claim],
    evidence: [evidence],
    pendingVerifications: [],
  }
  assert.match(validateReport(report).errors.join(" "), /缺少覆盖全部 apiLevels/)
  report.evidence = [{ ...evidence, claim: "API 25、26 的返回值", version: "API 25、26", apiLevels: [25, 26] }]
  assert.equal(validateReport(report).valid, true)
  assert.equal(validateReport({ ...report, findings: [{ ...claim, apiLevels: [26, 27] }] }).valid, false)
  assert.equal(validateReport({ ...report, findings: [{ ...claim, apiLevels: undefined }] }).valid, false)
  assert.equal(validateReport({ ...report, evidence: [{ ...evidence, apiLevels: undefined }] }).valid, false)
  const legacy = { ...report, reviewVersion: "1.1", findings: [{ ...claim, apiLevels: undefined }], evidence: [{ ...evidence, apiLevels: undefined }] }
  assert.equal(validateReport(legacy).valid, true)
  assert.equal(validateReport({ ...report, reviewVersion: "1.2" }).valid, false)
  await renderReport(legacy, join(root, "legacy"), "live-form")
  const extra = { ...evidence, id: "EVID-002" }
  const output = await renderReport({ ...report, evidence: [...report.evidence, extra] }, join(root, "out"), "live-form")
  const markdown = await readFile(output.markdownPath, "utf8")
  for (const heading of ["实际审查范围", "维度评分", "问题明细", "待确认项", "证据索引"]) {
    assert(markdown.includes("## " + heading))
  }
  assert.match(markdown, /\| ID \| 来源 \| 定位 \|/)
  assert.match(markdown, /\| EVID-001 \|/)
  assert.doesNotMatch(markdown, /apiLevels|核验 API|EVID-002/)
  const delivered = JSON.parse(await readFile(output.jsonPath, "utf8"))
  assert.equal(delivered.reviewVersion, "1.1")
  assert.deepEqual(delivered.findings[0].apiLevels, [26])
  assert.equal(delivered.evidence.length, 2)
  console.log("ok - frozen integrity, Markdown images and HTML rejection, source line locations and report API coverage")
} finally {
  await rm(root, { recursive: true, force: true })
}
