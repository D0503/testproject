#!/usr/bin/env node

import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import {tmpdir} from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { parseHtml, parseMarkdown } from "./lib/document-parser.mjs";
import { validateOfficialPageUrl } from "./lib/official-url.mjs";
import { codeViews, featurePreflight } from "./lib/review-feature-rules.mjs";

import { buildVisualReviewPlan } from "./lib/review-visual-plan.mjs";
import { semanticPreflight } from "./lib/review-semantic-candidates.mjs";
import { punctuationPreflight } from "./lib/review-punctuation.mjs";
import {validateSourceCapture} from './lib/source-capture.mjs';

const execFileAsync = promisify(execFile);
import {MAX_DOCUMENT_BYTES as MAX_BYTES, REVIEW_DOCUMENT_EXTENSIONS} from './lib/document-limits.mjs';
const SUPPORTED = new Set(REVIEW_DOCUMENT_EXTENSIONS);
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function normalizePath(value) {
  return resolve(value);
}

function isWithin(root, target) {
  const rel = relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function lineOf(content, index) {
  return content.slice(0, index).split("\n").length;
}

function locationFor(document, line, quote = null) {
  const section = [...document.sections].reverse().find((item) => item.lineStart <= line);
  return {
    source: document.sourcePath ?? document.canonicalUrl ?? document.sourceUrl,
    section: section?.heading ?? "文档开头",
    line,
    quote,
  };
}

function collectVersionStatements(content) {
  const statements = [];
  const lines = String(content).split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!/(?:API|SDK|HarmonyOS|鸿蒙|版本)/i.test(line)) continue;
    const versions = [...line.matchAll(/\b\d+(?:\.\d+){0,2}\b/g)].map((match) => match[0]);
    if (versions.length) statements.push({ line: index + 1, text: line.trim(), versions: [...new Set(versions)] });
  }
  return statements;
}

function collectSourceMetadata(content, fallbackUrl = null) {
  const declared = /(?:原文|来源)\s*[：:]\s*(https:\/\/[^\s)>]+)/i.exec(String(content))?.[1] ?? null;
  return { declaredSourceUrl: declared, suppliedOfficialUrl: fallbackUrl };
}

function parseArgs(argv) {
  const args = [...argv];
  const input = args.shift();
  let output = null;
  const supplements = [];
  let maxEvidencePages = 12;
  while (args.length) {
    const option = args.shift();
    if (option === "--output" && args.length) output = resolve(args.shift());
    else if (option === '--supplement' && args.length) supplements.push(resolve(args.shift()));
    else if (option === "--max-evidence-pages" && args.length) maxEvidencePages = Number(args.shift());
    else
      throw new Error("用法: node prepare-review.mjs <file|directory|URL> [--supplement <file|directory>] [--output <json>] [--max-evidence-pages 12]");
  }
  if (!input || !Number.isInteger(maxEvidencePages) || maxEvidencePages < 1 || maxEvidencePages > 100) {
    throw new Error("输入缺失，或 --max-evidence-pages 必须是 1–100 的整数");
  }
  return { input, output, maxEvidencePages, supplements };
}

async function parseLocalDocument(sourcePath, metadata = {}) {
  const fileStat = await stat(sourcePath);
  if (!fileStat.isFile()) throw new Error(`不是普通文件: ${sourcePath}`);
  if (fileStat.size > MAX_BYTES) throw new Error(`文件超过 ${MAX_BYTES} 字节上限: ${sourcePath}`);
  const bytes = await readFile(sourcePath);
  const raw = bytes.toString("utf8");
  const extension = extname(sourcePath).toLowerCase();
  if (!SUPPORTED.has(extension)) throw new Error(`不支持的文件类型: ${sourcePath}`);
  const sourceFormat = [".html", ".htm"].includes(extension)
    ? "html"
    : [".md", ".markdown"].includes(extension)
      ? "markdown"
      : "text";
  const parsed = sourceFormat === "html" ? parseHtml(raw, { baseUrl: metadata.officialUrl }) : parseMarkdown(raw);
  const document = {
    id: metadata.id ?? basename(sourcePath, extension),
    sourcePath,
    sourceUrl: metadata.officialUrl ?? null,
    canonicalUrl: metadata.canonicalUrl ?? metadata.officialUrl ?? null,
    retrievalMethod: metadata.retrievalMethod ?? "local_file",
    sourceFormat,
    bytes: bytes.length,
    sha256: sha256(bytes),
    expectedSha256: metadata.sha256 ?? null,
    observedFileModifiedAt: fileStat.mtime.toISOString(),
    capturedAt: metadata.capturedAt ?? null,
    declaredUpdatedAt: metadata.declaredUpdatedAt ?? null,
    contentStatus: metadata.contentStatus ?? null,
    sourceMetadata: collectSourceMetadata(raw, metadata.officialUrl ?? null),
    versionStatements: collectVersionStatements(parsed.contentMarkdown),
    ...parsed,
  };
  if (sourceFormat !== "html")
    Object.defineProperty(document, "punctuationMarkdown", { value: raw });
  return document;
}

async function fetchOfficialDocument(input) {
  const requestUrl = validateOfficialPageUrl(input);
  const captureDirectory = await mkdtemp(join(tmpdir(), 'review-url-capture-'));
  const outputFile = join(captureDirectory, 'fetch.json');
  let fetched;
  let keepFailure = false;
  try {
    try {
      await execFileAsync(process.execPath, [join(SCRIPT_DIR, 'fetch-doc.mjs'), requestUrl, '--output', outputFile], {
        encoding: 'utf8', maxBuffer: 4 * MAX_BYTES, windowsHide: true,
      });
    } catch (error) {
      if (![0, 1].includes(error?.code)) {
        keepFailure = await exists(`${outputFile}.failure.json`);
        throw new Error(`官网抓取失败: ${String(error?.stderr || error?.message || error).trim()}${keepFailure ? `；已保留原始响应: ${outputFile}.failure.json` : ''}`);
      }
    }
    fetched = JSON.parse(await readFile(outputFile, 'utf8'));
    validateSourceCapture(fetched.sourceCapture);
  } finally {
    if (!keepFailure) await rm(captureDirectory, {recursive: true, force: true});
  }
  return {
    id:
      fetched.documentId ??
      new URL(fetched.canonicalUrl).pathname.split("/").filter(Boolean).at(-1) ??
      "official-document",
    sourcePath: null,
    sourceUrl: requestUrl,
    canonicalUrl: fetched.canonicalUrl,
    retrievalMethod: fetched.retrievalMethod,
    sourceFormat: "markdown",
    bytes: Buffer.byteLength(fetched.contentMarkdown, "utf8"),
    sha256: fetched.contentSha256,
    expectedSha256: null,
    observedFileModifiedAt: null,
    capturedAt: fetched.retrievedAt,
    declaredUpdatedAt: fetched.updatedDate ?? fetched.displayUpdateTime ?? null,
    contentStatus: fetched.warnings?.includes("possible_js_shell") ? "possible-js-shell" : "page-body-present",
    fetchWarnings: fetched.warnings ?? [],
    sourceCapture: fetched.sourceCapture,
    sourceMetadata: collectSourceMetadata(fetched.contentMarkdown, fetched.canonicalUrl),
    versionStatements: collectVersionStatements(fetched.contentMarkdown),
    title: fetched.title,
    contentMarkdown: fetched.contentMarkdown,
    contentText: fetched.contentText,
    sections: fetched.sections,
    codeBlocks: fetched.codeBlocks,
    links: fetched.links,
  };
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function readManifest(manifestPath, integrity) {
  const manifestStat = await stat(manifestPath);
  if (manifestStat.size > MAX_BYTES) throw new Error(`内部快照索引超过 ${MAX_BYTES} 字节上限`);
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch (error) {
    throw new Error(`无法解析内部快照索引 ${manifestPath}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!Array.isArray(manifest.snapshots)) throw new Error("内部快照索引缺少 snapshots 数组");
  const root = dirname(manifestPath);
  const rootRealPath = await realpath(root);
  const documents = [];
  const defaultCapture = manifest.capture?.capturedAt ?? null;
  for (const snapshot of manifest.snapshots) {
    if (!snapshot || typeof snapshot.localPath !== "string") {
      integrity.errors.push("清单快照缺少 localPath");
      continue;
    }
    for (const media of snapshot.media ?? []) {
      if (media.status !== "captured") { integrity.warnings.push(`图片未冻结: ${media.url}；${media.reason ?? "无法获取"}`); continue; }
      try {
        const mediaPath = resolve(root, media.localPath);
        if (!isWithin(root, mediaPath) || !isWithin(rootRealPath, await realpath(mediaPath))) throw new Error("媒体路径逃逸");
        if (sha256(await readFile(mediaPath)) !== media.sha256) throw new Error("媒体哈希不一致");
      } catch (error) { integrity.errors.push(`图片完整性失败: ${media.localPath}: ${error.message}`); }
    }
    if (snapshot.mediaIntegrity?.unresolvedImages) integrity.warnings.push(`${snapshot.localPath} 转换时有图片丢失，必须补取原图`);
    const sourcePath = resolve(root, snapshot.localPath);
    if (!isWithin(root, sourcePath)) {
      integrity.errors.push(`清单路径逃逸资料集目录: ${snapshot.localPath}`);
      continue;
    }
    if (!(await exists(sourcePath))) {
      integrity.errors.push(`清单文件不存在: ${snapshot.localPath}`);
      continue;
    }
    const sourceRealPath = await realpath(sourcePath);
    if (!isWithin(rootRealPath, sourceRealPath)) {
      integrity.errors.push(`清单路径通过链接逃逸资料集目录: ${snapshot.localPath}`);
      continue;
    }
    const document = await parseLocalDocument(sourceRealPath, {
      ...snapshot,
      capturedAt: snapshot.capturedAt ?? defaultCapture,
      declaredUpdatedAt: snapshot.updatedAt ?? null,
      retrievalMethod: "manifest_snapshot",
    });
    if (snapshot.fetchEvidencePath) {
      try {
        const evidencePath = resolve(root, snapshot.fetchEvidencePath);
        if (!isWithin(root, evidencePath) || !isWithin(rootRealPath, await realpath(evidencePath)))
          throw new Error('抓取证据路径逃逸');
        const raw = await readFile(evidencePath, 'utf8');
        if (sha256(raw) !== snapshot.fetchEvidenceSha256) throw new Error('抓取证据 SHA-256 不匹配');
        const captured = JSON.parse(raw);
        validateSourceCapture(captured.sourceCapture);
        document.sourceCaptureRef = {path: evidencePath, sha256: snapshot.fetchEvidenceSha256,
          available: !!captured.sourceCapture};
      } catch (error) { integrity.errors.push(`原始响应完整性失败: ${snapshot.localPath}: ${error.message}`); }
    }
    documents.push(document);
    const hashMatches = typeof snapshot.sha256 === "string" && snapshot.sha256.toLowerCase() === document.sha256;
    integrity.items.push({
      id: document.id,
      source: sourcePath,
      officialUrl: document.sourceUrl,
      expectedSha256: snapshot.sha256 ?? null,
      sha256: document.sha256,
      hashMatches,
      capturedAt: document.capturedAt,
      observedFileModifiedAt: document.observedFileModifiedAt,
    });
    if (!hashMatches) integrity.errors.push(`SHA-256 不匹配: ${snapshot.localPath}`);
  }
  if (!defaultCapture) integrity.warnings.push("官网抓取时间未记录；未使用本地修改时间替代");
  return { manifest, documents, root };
}

async function readDirectory(inputPath, integrity) {
  const manifestPath = join(inputPath, "source-manifest.json");
  if (await exists(manifestPath)) {
    integrity.manifestUsed = true;
    return { ...(await readManifest(manifestPath, integrity)), manifestPath };
  }
  const entries = (await readdir(inputPath, { withFileTypes: true }))
    .filter((item) => item.isFile() && SUPPORTED.has(extname(item.name).toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  const documents = [];
  for (const entry of entries) {
    const document = await parseLocalDocument(join(inputPath, entry.name));
    documents.push(document);
    integrity.items.push({
      id: document.id,
      source: document.sourcePath,
      officialUrl: null,
      expectedSha256: null,
      sha256: document.sha256,
      hashMatches: null,
      capturedAt: null,
      observedFileModifiedAt: document.observedFileModifiedAt,
    });
  }
  return { manifest: null, documents, root: inputPath, manifestPath: null };
}

function collectMarkdownTargets(markdown) {
  const targets = [];
  for (const match of markdown.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
    targets.push({
      target: match[1].trim().replace(/^<|>$/g, ""),
      index: match.index,
      image: match[0].startsWith("!"),
    });
  }
  return targets;
}

function addCandidate(candidates, type, message, locations = [], details = {}) {
  candidates.push({
    id: `PRE-${String(candidates.length + 1).padStart(3, "0")}`,
    type,
    message,
    locations,
    details: { featureId: "common", ruleId: type, requiresSemanticReview: true, ...details },
  });
}

function maskCodeStringsAndComments(line) {
  let output = "";
  let quote = null;
  let escaped = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    const next = line[index + 1];
    if (quote) {
      output += "x";
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = null;
      continue;
    }
    if (character === "/" && next === "/") return output.padEnd(line.length, "x");
    if (["'", '"', "`"].includes(character)) {
      quote = character;
      output += "x";
      continue;
    }
    output += character;
  }
  return output;
}

function collectCodeFormattingAnomalies(content) {
  const anomalies = [];
  const lines = String(content).split("\n");
  const uncommented = codeViews(String(content)).readable.split("\n");
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const searchable = maskCodeStringsAndComments(uncommented[lineIndex]);
    for (const match of searchable.matchAll(/(?:=>|===|!==|==|!=|>=|<=|&&|\|\||[?:,;=+\-*/%<>])([ \t]{2,})(?=\S)/g)) {
      anomalies.push({
        lineIndex,
        line: line.trim(),
        column: match.index + match[0].length - match[1].length + 1,
        whitespaceLength: match[1].length,
      });
    }
  }
  return anomalies;
}

// 保守检查完整可定位的块；续行和不完整片段不用于推断同层缩进。
function collectCodeIndentationAnomalies(content, language) {
  if (!/^(?:arkts|ets|ts|typescript|js|javascript)$/i.test(language ?? "")) return [];
  const lines = String(content).split("\n");
  const code = codeViews(String(content)).code.split("\n");
  const anomalies = [];
  const stack = [{ siblings: [] }];
  const indents = [];
  const enforceTwoSpaces = /^(?:arkts|ets|ts|typescript)$/i.test(language);
  let continuationDepth = 0;
  let previousContinuation = false;
  const add = (row, category, expectedIndent) => {
    if (anomalies.some((item) => item.lineIndex === row.lineIndex)) return;
    anomalies.push({ ...row, category, expectedIndent });
  };
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const text = code[lineIndex].trim();
    if (!text) continue;
    // 若行首属于多行字符串或注释，则不将后面的代码当作独立语句。
    const first = lines[lineIndex].search(/\S/);
    if (code[lineIndex][first] === " ") continue;
    const indent = lines[lineIndex].match(/^[ \t]*/)[0];
    const row = { lineIndex, line: lines[lineIndex].trim(), column: 1, actualIndent: indent };
    indents.push(row);
    if (/ /.test(indent) && /\t/.test(indent)) add(row, "mixed-indentation");
    const continuing = continuationDepth > 0 || previousContinuation || /^[.?,:]/.test(text);
    if (!continuing && !/^[}\])]/.test(text)) stack.at(-1).siblings.push(row);
    for (const character of text) {
      if (character === "(" || character === "[") continuationDepth++;
      if (character === ")" || character === "]") continuationDepth = Math.max(0, continuationDepth - 1);
      if (character === "{") stack.push({ opener: row, siblings: [], checkStep: !continuing && text.endsWith("{") });
      if (character === "}" && stack.length > 1) {
        const frame = stack.pop();
        if (/^}/.test(text) && frame.opener.lineIndex !== lineIndex && indent !== frame.opener.actualIndent)
          add(row, "misaligned-closing-brace", frame.opener.actualIndent);
        // 一致性检查与规范步长分别判断，不能因整块一致使用四空格而漏报。
        const counts = new Map();
        for (const sibling of frame.siblings) counts.set(sibling.actualIndent, (counts.get(sibling.actualIndent) ?? 0) + 1);
        const ranked = [...counts].sort((a, b) => b[1] - a[1]);
        if (ranked[0]?.[1] >= 2 && ranked[0][1] > (ranked[1]?.[1] ?? 0)) {
          for (const sibling of frame.siblings)
            if (sibling.actualIndent !== ranked[0][0]) add(sibling, "inconsistent-indentation", ranked[0][0]);
        }
        if (enforceTwoSpaces && frame.checkStep && /^ *$/.test(frame.opener.actualIndent)) {
          const expectedIndent = frame.opener.actualIndent + "  ";
          const reportedIndents = new Set();
          for (const sibling of frame.siblings) {
            if (sibling.lineIndex === frame.opener.lineIndex || !/^ *$/.test(sibling.actualIndent) ||
                sibling.actualIndent === expectedIndent || reportedIndents.has(sibling.actualIndent)) continue;
            reportedIndents.add(sibling.actualIndent);
            add(sibling, "indentation-step", expectedIndent);
            const candidate = anomalies.find(item => item.lineIndex === sibling.lineIndex && item.category === "indentation-step");
            if (candidate) Object.assign(candidate, {
              expectedStep: 2,
              actualStep: sibling.actualIndent.length - frame.opener.actualIndent.length,
              parentLineIndex: frame.opener.lineIndex,
            });
          }
        }
      }
    }
    previousContinuation = /(?:[,=+*/?:|&-]|=>)\s*$/.test(text);
  }
  const tabRows = indents.filter((row) => /^\t+$/.test(row.actualIndent));
  const spaceRows = indents.filter((row) => /^ +$/.test(row.actualIndent));
  if (tabRows.length && spaceRows.length) {
    // 两类各定位一处，避免整块刷屏，也不擅自指定其中一种为正确风格。
    for (const row of [tabRows[0], spaceRows[0]]) add(row, "mixed-indentation");
  }
  return anomalies;
}

async function buildPreflight(documents, root, manifest) {
  const candidates = [];

  for (const document of documents) {
    const content = document.contentMarkdown;
    for (const match of content.matchAll(/\bDOCREVIEWCODEBLOCK\w*\b/g))
      addCandidate(candidates, 'conversion-artifact', '正文含转换占位符，须对照原始响应或原网页判断，不能直接确认为文档缺陷。',
        [locationFor(document, lineOf(content, match.index), match[0])], {requiresSourceReview: true});
    if (!/^#\s+\S+/m.test(content))
      addCandidate(candidates, "missing-h1", "文档缺少一级标题。", [locationFor(document, 1)]);
    if (
      document.contentStatus === "navigation-only" ||
      (document.contentText.length < 200 && document.links.length > 0)
    ) {
      addCandidate(candidates, "navigation-only", "页面正文很短且主要承担导航职责。", [locationFor(document, 1)]);
    }
    for (const block of document.codeBlocks) {
      if (!block.language)
        addCandidate(candidates, "unlabeled-code-fence", "代码围栏未声明语言。", [
          locationFor(document, block.startLine),
        ]);
      for (const anomaly of collectCodeFormattingAnomalies(block.content)) {
        addCandidate(
          candidates,
          "code-formatting-anomaly",
          "代码中的分隔符或运算符后出现连续空白，可能是抓取或编辑造成的格式瑕疵。",
          [locationFor(document, block.startLine + anomaly.lineIndex + 1, anomaly.line)],
          { category: "extra-whitespace", column: anomaly.column, whitespaceLength: anomaly.whitespaceLength },
        );
      }
      for (const anomaly of collectCodeIndentationAnomalies(block.content, block.language)) {
        const { lineIndex, line, ...details } = anomaly;
        addCandidate(candidates, "code-formatting-anomaly", details.category === "indentation-step"
          ? "ArkTS/TS 示例默认每层缩进 2 个空格；当前块的缩进步长不符合默认规范，需结合上下文复核。"
          : "示例代码存在可疑的缩进混用、同层缩进偏差或闭合花括号错位，需结合上下文复核。", [
          locationFor(document, block.startLine + lineIndex + 1, line),
        ], { ...details, ruleId: details.category, language: block.language });
      }
      const missingSymbols = [];
      if (
        /\blistItems\b/.test(block.content) &&
        !/(?:let|const|private|public|protected|@State|@Local|@Prop|@Param)\s+(?:\w+\s+)*listItems\b/.test(
          block.content,
        )
      )
        missingSymbols.push("listItems");
      if (/\bListItemData\b/.test(block.content) && !/(?:interface|type|class)\s+ListItemData\b/.test(block.content))
        missingSymbols.push("ListItemData");
      if (missingSymbols.length) {
        addCandidate(
          candidates,
          "missing-variable-context",
          `代码块使用但未实际声明上下文符号：${missingSymbols.join("、")}。`,
          [locationFor(document, block.startLine)],
          { symbols: missingSymbols },
        );
      }
      for (const match of codeViews(block.content).code.matchAll(
        /\.\s*(\w+)\s*\(\s*(?:\w+\.)?sdkApiVersion\s*(?:>=|>)\s*(\d+)(?:\.0(?:\.0)?)?\s*\?/g,
      )) {
        const api = match[1];
        addCandidate(
          candidates,
          "unguarded-versioned-api-invocation",
          `版本判断位于 ${api} 的参数表达式内，没有避开接口调用本身；需核对该接口是否在低版本可用及外层控制流。`,
          [locationFor(document, block.startLine + lineOf(block.content, match.index), match[0].trim())],
          {
            api,
            guardThreshold: Number(match[2]),
            guardKind: "argument_only",
            risk: "unavailable-member-invocation",
            featureId: "common",
            ruleId: "argument-only-version-guard",
            requiresSemanticReview: true,
          },
        );
      }
      for (const match of block.content.matchAll(/开发者需要(?:自定义|替换|补充)[^\n]*/g)) {
        addCandidate(candidates, "external-example-context", "示例依赖开发者自行补充的上下文，可能无法直接复制运行。", [
          locationFor(document, block.startLine + lineOf(block.content, match.index) - 1, match[0]),
        ]);
      }
    }

    // 最小/最大高度使用同一“窗口宽度”公式时，要求明确基准并与配图交叉组合核对。
    const tableLines = content.split("\n");
    for (let row = 0; row < tableLines.length; row++) {
      if (!tableLines[row].includes("最小高度") || !tableLines[row].includes("最大高度")) continue;
      const headers = tableLines[row].split("|").map(cell => cell.trim());
      const min = headers.findIndex(cell => cell.includes("最小高度"));
      const max = headers.findIndex(cell => cell.includes("最大高度"));
      for (let next = row + 1; next < tableLines.length && tableLines[next].includes("|"); next++) {
        const cells = tableLines[next].split("|").map(cell => cell.trim());
        if (cells[min] && cells[min] === cells[max] && /窗口宽度/.test(cells[min])) {
          addCandidate(candidates, "dimension-formula-reference", "最小与最大高度采用相同窗口宽度表达式，计算基准可能指代不清；代入当前宽度会锁定高度，需对照自由比例说明及配图边界组合。不得直接推定正确公式。", [locationFor(document, next + 1, tableLines[next])]);
          break;
        }
      }
    }
    for (const link of collectMarkdownTargets(content)) {
      const line = lineOf(content, link.index);
      if (/^https:\/\/media:/i.test(link.target)) {
        addCandidate(candidates, "unresolved-media-reference", "站内媒体引用无法作为当前资料集中的可访问资源。", [
          locationFor(document, line, link.target),
        ]);
        continue;
      }
      if (/^[a-z][a-z0-9+.-]*:/i.test(link.target) || link.target.startsWith("#")) continue;
      if (!document.sourcePath) continue;
      const cleanTarget = decodeURIComponent(link.target.split(/[?#]/)[0]);
      if (!cleanTarget) continue;
      const targetPath = resolve(dirname(document.sourcePath), cleanTarget);
      if (!isWithin(document.reviewRoot ?? root, targetPath) || !(await exists(targetPath))) {
        addCandidate(
          candidates,
          "broken-relative-link",
          "相对链接在资料集内无法解析。",
          [locationFor(document, line, link.target)],
          { targetPath },
        );
      }
    }
  }

  for (const item of punctuationPreflight(documents, locationFor))
    addCandidate(candidates, item.type, item.message, item.locations, item.details);

  for (const item of semanticPreflight(documents, locationFor))
    addCandidate(candidates, item.type, item.message, item.locations, item.details);

  const featureChecks = featurePreflight(documents, locationFor);
  for (const item of featureChecks.candidates)
    addCandidate(candidates, item.type, item.message, item.locations, item.details);
  if (manifest) {
    const unsnapshotted = Array.isArray(manifest.officialReferences)
      ? manifest.officialReferences.filter((item) => item?.snapshotStatus !== "snapshotted")
      : [];
    if (unsnapshotted.length) {
      addCandidate(
        candidates,
        "unsnapshotted-official-references",
        `${unsnapshotted.length} 个官方关联引用未包含在当前快照中。`,
        [],
        {
          count: unsnapshotted.length,
          sampleUrls: unsnapshotted.slice(0, 12).map((item) => item.url),
        },
      );
    }
    const unresolvedMedia = Array.isArray(manifest.mediaReferences)
      ? manifest.mediaReferences.filter((item) => item?.status !== "resolved")
      : [];
    if (unresolvedMedia.length) {
      addCandidate(
        candidates,
        "manifest-unresolved-media",
        `清单记录 ${unresolvedMedia.length} 个未解析媒体引用。`,
        [],
        { count: unresolvedMedia.length },
      );
    }
  }
  return {
    candidates,
    coverage: {
      common: [
        "structure",
        "code-formatting",
        "chinese-punctuation",
        "example-context",
        "example-parameters-and-configuration",
        "cross-document-assertions",
        "argument-only-version-guard",
        "links-media",
        "source-integrity",
      ],
      ...featureChecks.coverage,
      punctuation: { candidateOnly: true, completeLanguageCoverage: false, weakRules: ["mixed-style", "list-endings"], manualReviewRequired: ["标点语境、跨段引用与技术记法", "抓取转换造成的标点异常"] },
    },
  };
}

export async function prepareReview(rawInput, options = {}) {
  const maxEvidencePages = options.maxEvidencePages ?? 12;
  const integrity = { status: "verified", manifestUsed: false, items: [], warnings: [], errors: [] };
  let kind;
  let inputValue;
  let documents;
  let root;
  let manifest = null;
  let manifestPath = null;

  if (/^https?:\/\//i.test(rawInput)) {
    kind = "url";
    inputValue = validateOfficialPageUrl(rawInput);
    const document = await fetchOfficialDocument(inputValue);
    documents = [document];
    root = null;
    integrity.items.push({
      id: document.id,
      source: document.canonicalUrl,
      officialUrl: document.canonicalUrl,
      expectedSha256: null,
      sha256: document.sha256,
      hashMatches: null,
      capturedAt: document.capturedAt,
      observedFileModifiedAt: null,
    });
    integrity.warnings.push(...(document.fetchWarnings ?? []));
  } else {
    inputValue = normalizePath(rawInput);
    const inputStat = await stat(inputValue);
    if (inputStat.isDirectory()) {
      kind = "directory";
      ({ documents, root, manifest, manifestPath } = await readDirectory(inputValue, integrity));
    } else if (inputStat.isFile() && basename(inputValue).toLowerCase() === "source-manifest.json") {
      throw new Error("不接受 source-manifest.json 作为输入；请提供其所在文档目录");
    } else if (inputStat.isFile()) {
      kind = "file";
      root = dirname(inputValue);
      const document = await parseLocalDocument(inputValue);
      documents = [document];
      integrity.items.push({
        id: document.id,
        source: document.sourcePath,
        officialUrl: null,
        expectedSha256: null,
        sha256: document.sha256,
        hashMatches: null,
        capturedAt: null,
        observedFileModifiedAt: document.observedFileModifiedAt,
      });
    } else throw new Error(`不支持的输入: ${inputValue}`);
  }

  const supplementalInputs = [];
  for (const supplement of options.supplements || []) {
    const extra = await prepareReview(supplement, {maxEvidencePages});
    supplementalInputs.push(extra.input.value);
    const key = doc => {
      if (doc.canonicalUrl || doc.sourceUrl) {
        const url = new URL(doc.canonicalUrl || doc.sourceUrl);url.hash='';url.search='';return url.href;
      }
      return doc.sourcePath;
    };
    const identities = new Set(documents.map(key));
    for (const doc of extra.documents) {
      if (identities.has(key(doc))) continue;
      identities.add(key(doc));
      const originalId = doc.id;
      if (documents.some(item=>item.id===doc.id)) doc.id=`supplement-${documents.length+1}-${doc.id}`;
      doc.reviewRoot = extra.input.kind === 'file' ? dirname(extra.input.value) : extra.input.value;
      doc.supplemental = true;
      documents.push(doc);
      for (const item of extra.sourceIntegrity.items.filter(item=>item.source===doc.sourcePath || item.source===doc.canonicalUrl || item.id===originalId))
        integrity.items.push({...item,id:doc.id});
    }
    integrity.manifestUsed ||= extra.sourceIntegrity.manifestUsed;
    integrity.warnings.push(...extra.sourceIntegrity.warnings);
    integrity.errors.push(...(extra.sourceIntegrity.errors || []));
  }
  const documentIds = new Set();
  for (const document of documents) {
    const originalId = document.id;
    if (documentIds.has(document.id)) {
      const identity = document.sourcePath || document.canonicalUrl || document.sourceUrl;
      document.id = `${originalId}-${sha256(identity).slice(0, 8)}`;
      while (documentIds.has(document.id)) document.id += '-2';
      for (const item of integrity.items.filter(item => item.source === identity)) item.id = document.id;
    }
    documentIds.add(document.id);
  }
  if (!documents.length) integrity.errors.push("没有可审查文档");
  integrity.status = integrity.errors.length ? "failed" : integrity.warnings.length ? "partial" : "verified";
  const preflight = await buildPreflight(documents, root, manifest);
  return {
    reviewPreparationVersion: "1.0",
    mode: "document-review",
    input: { kind, value: inputValue, manifestPath, reviewedSources: documents.length,
      ...(supplementalInputs.length ? {supplementalInputs} : {}) },
    sourceIntegrity: integrity,
    documents,
    visualReviewPlan: await buildVisualReviewPlan(documents, root),
    preflightCandidates: preflight.candidates,
    preflightDispositionVersion: '1.0',
    reviewCompletionVersion: '1.0',
    reviewGroupingVersion: '2.0',
    findingAdmissionVersion: '1.0',
    reviewSubmissionVersion: '1.0',
    sourceReviewVersion: '1.0',
    structureReviewVersion: '1.1',
    preflightCoverage: preflight.coverage,
    evidenceBudget: { maxPages: maxEvidencePages, usedPages: 0 },
  };
}

async function main() {
  const { input, output, maxEvidencePages, supplements } = parseArgs(process.argv.slice(2));
  const result = await prepareReview(input, { maxEvidencePages, supplements });
  const json = `${JSON.stringify(result, null, 2)}\n`;
  if (output) {
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, json, "utf8");
    process.stdout.write(
      `${JSON.stringify({ status: result.sourceIntegrity.status, output, documents: result.documents.length, candidates: result.preflightCandidates.length })}\n`,
    );
  } else process.stdout.write(json);
}

if (pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    process.stderr.write(
      `${JSON.stringify({ status: "error", error: error instanceof Error ? error.message : String(error) }, null, 2)}\n`,
    );
    process.exitCode = 2;
  });
}
