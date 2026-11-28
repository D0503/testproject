#!/usr/bin/env node

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve } from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { validateDevelopmentReport, validateDevelopmentReportCollection } from "./validate-development-report.mjs";
import { resolveReportOutputDirectory, resolveFeatureOutputDirectory } from "./lib/report-output.mjs";

const statusLabels = {
  passed: "通过", failed: "失败", blocked: "阻塞", not_run: "未执行", inconclusive: "无法判定",
  passed_with_spec_conflict: "通过（存在规范冲突）", build_passed_runtime_pending: "构建通过，运行待验证",
  supported: "支持", upgrade_required: "需要升级", insufficient_context: "信息不足",
};
const layerLabels = { static: "静态检查", sdk: "SDK", build: "构建", install: "安装", runtime: "运行", visual: "视觉" };
const label = (value) => statusLabels[value] ?? value ?? "未记录";
const cell = (value) => String(value ?? "未记录").replaceAll("|", "\\|").replace(/[\r\n]+/g, " ");

function reportDetail(report, outputDirectory) {
  const lines = [
    `- 场景：${report.capabilityPackage.scenarioId} · ${report.input.goal}`,
    `- 总结果：**${label(report.verdict.status)}**；${report.verdict.summary}`,
    `- 技术路线：${report.capabilityPackage.route}`,
    `- 判据冻结时间：${report.capabilityPackage.frozenAt ?? "未记录"}`,
    `- 设备类型：${{ "real-device": "真机", emulator: "模拟器" }[report.input.deviceType] ?? "未标注"}；设备标识：${report.input.device || "未记录"}`,
    `- 系统版本：${report.input.osVersion || "未记录"}；SDK：${report.input.buildEnvironment?.sdk || "未记录"}`,
    `- 兼容性：${label(report.compatibility.status)}${report.compatibility.reasons.length ? `；${report.compatibility.reasons.join("；")}` : ""}`,
    "",
    "### 验证范围与依据", "",
  ];
  if (report.normativeBasis.length) {
    for (const criterion of report.normativeBasis) {
      const sources = criterion.sources.map((source) => {
        const name = source.title || source.snapshotId;
        return source.officialUrl ? `[${name}](${source.officialUrl})` : `${name}（官网链接缺失）`;
      });
      lines.push(`- ${criterion.id}：${criterion.statement}${sources.length ? `（${[...new Set(sources)].join("、")}）` : ""}`);
    }
  } else lines.push("未记录判据明细。");
  lines.push("", "### 实际观察", "");
  for (const level of ["runtime", "visual"]) {
    const check = report.checks[level];
    if (check) lines.push(`- ${layerLabels[level]}：${label(check.status)}。${check.summary}`);
  }
  const navigation = report.evidence.filter((item) => Array.isArray(item.details?.executedSteps));
  for (const item of navigation) {
    lines.push(`- 操作记录：${item.summary}${item.details.targetDescription ? `；目标：${item.details.targetDescription}` : ""}`);
    for (const step of item.details.executedSteps)
      lines.push(`  - ${step.stepId}：${step.action ?? "操作"}，${label(step.status)}${step.reason ? `；${step.reason}` : ""}`);
    if (item.details.failure?.actual) lines.push(`  - 失败详情：${item.details.failure.actual}`);
  }
  if (!navigation.length) lines.push("- 操作步骤：报告未单独记录，实际观察以以上运行和视觉结论为准。");
  lines.push("", "### 分层检查", "", "| 检查 | 必需 | 结果 | 说明 |", "|---|---|---|---|");
  for (const [level, check] of Object.entries(report.checks)) {
    const summary = ["runtime", "visual"].includes(level) ? "见实际观察" : check.summary;
    lines.push(`| ${cell(layerLabels[level] ?? level)} | ${check.required ? "是" : "否"} | ${cell(label(check.status))} | ${cell(summary)} |`);
  }
  if (report.buildDiagnosis) {
    const d = report.buildDiagnosis;
    const labels = { unknown: "原因待确认", implementation_error: "AI 实现错误", environment_issue: "工程或环境问题", official_documentation: "官网文档问题" };
    const decisions = { investigate_only: "只读排查，不猜测修改", repair_according_to_official: "按官网修复，更新实施记录并重新验证", resolve_prerequisites: "在授权范围内处理工程前提，无法处理则报告阻塞", stop_repair: "停止修改和重试，保留失败现场" };
    lines.push("", "### 构建失败归因", "", `- 原因：${labels[d.category] ?? d.category}`, `- 结论：${d.summary}`, `- 处理：${decisions[d.decision] ?? d.decision}`, `- 构建日志 SHA-256：\`${d.buildLog.sha256}\`（过程文件不随报告交付）`);
    for (const ref of d.evidence) lines.push(`- ${ref.type}：${ref.lineStart}–${ref.lineEnd} 行 · SHA-256：\`${ref.sha256}\``);
    if (d.premises?.basis) lines.push(`- 前提核对：${d.premises.basis}`);
    lines.push("- 归因由 AI 对照证据分析，程序只校验记录结构。");
  }
  lines.push("", "### 实现摘要", "");
  if (!report.implementation) lines.push("未记录实施信息。");
  else {
    const implementation = report.implementation;
    const stepStatus = { applied: "已实施", partial: "部分实施", not_applied: "未实施", existing: "现有代码满足" };
    lines.push(`- 实施记录：${{ recorded: "已记录", missing: "缺失", not_started: "未开始" }[implementation.recordStatus] ?? implementation.recordStatus}；基线：${implementation.baselineAvailable ? "已提供" : "缺失，无法确认本次代码变化"}`);
    for (const step of implementation.steps) {
      const locations = [...new Set(step.locations.map((item) => item.path))];
      const shown = locations.slice(0, 3).map((path) => `\`${path}\``).join("、");
      lines.push(`- ${step.id}（${stepStatus[step.status] ?? step.status}）：${step.description}${shown ? ` 位置：${shown}${locations.length > 3 ? ` 等 ${locations.length} 个文件` : ""}。` : ""}`);
      for (const issue of step.issues) lines.push(`  - 待确认：${issue}`);
      for (const basis of step.basis) if (basis.type !== "criteria") lines.push(`  - ${basis.type === "engineering_choice" ? "工程配套选择" : "依据待确认"}：${basis.reason}`);
    }
    for (const req of implementation.requirements ?? []) if (req.review?.status !== "passed") lines.push(`- ${req.criteriaId} 待解决：${req.review?.basis ?? "尚未完成契约对照"}`);
    if (implementation.uncoveredChanges.length) lines.push(`- 未被实施步骤覆盖的变更：${implementation.uncoveredChanges.map((path) => `\`${path}\``).join("、")}`);
    lines.push(`- 变更文件：${report.changes.length} 个；完整 diff、实施映射与哈希见 [结构化报告](development-verification-report.json)。`);
    lines.push("- 来源和记录覆盖由程序校验；语义符合性及运行效果仍以对应验证结果为准。");
  }
  lines.push("", "### 异常与待验证", "");
  const issues = [];
  for (const pending of report.pendingVerifications) issues.push(`${pending.id}（${layerLabels[pending.level] ?? pending.level}）：${pending.reason}`);
  if (report.compatibility.status !== "supported") issues.push(`兼容性${label(report.compatibility.status)}：${report.compatibility.reasons.join("；") || "原因未记录"}`);
  for (const [level, check] of Object.entries(report.checks)) if (check.required && check.status !== "passed") issues.push(`${layerLabels[level] ?? level} ${label(check.status)}：${check.summary}`);
  if (report.capabilityPackage.conflictingCriteriaRefs?.length) issues.push(`规范冲突：${report.capabilityPackage.conflictingCriteriaRefs.join("、")}；本次匹配：${report.verdict.matchedCriteriaRefs.join("、") || "未确定"}。`);
  lines.push(...(issues.length ? issues.map((item) => `- ${item}`) : ["无待验证项。运行或视觉证据限制见实际观察。"]));
  lines.push("", "### 截图与证据", "");
  const screenshots = new Map();
  for (const item of report.evidence.filter((item) => item.type === "screenshot")) {
    const key = item.sha256 || item.path || item.id;
    const group = screenshots.get(key) ?? [];
    group.push(item); screenshots.set(key, group);
  }
  if (!screenshots.size) lines.push("无截图记录。");
  for (const group of screenshots.values()) {
    const item = group.find((entry) => !entry.previewMissing && entry.path) ?? group[0];
    lines.push(`- ${group.map((entry) => `${entry.id}：${entry.summary}`).join("；")}`);
    if (item.previewMissing || !item.path) lines.push("", "截图文件缺失，无法预览。", "");
    else {
      const path = outputDirectory ? relative(outputDirectory, item.path) : item.path;
      const url = path.replaceAll("\\", "/").split("/").map(encodeURIComponent).join("/");
      const caption = String(item.summary || "设备截图").replace(/[\[\]\r\n]/g, " ");
      lines.push("", `![${caption}](<${url}>)`, "");
    }
  }
  const otherEvidence = report.evidence.filter((item) => item.type !== "screenshot");
  if (otherEvidence.length) {
    lines.push("", "其他证据：");
    for (const item of otherEvidence)
      lines.push(`- ${item.id}（${item.type}）：${item.type === "visual_judgment" ? "判图结论见实际观察" : item.summary}`);
  }
  lines.push("- 执行日志和组件树属于过程材料，交付后其原始路径可能不可用。", "");
  return lines;
}

export function developmentReportMarkdown(report, outputDirectory) {
  return [`# 代码开发验证报告`, "", `- 工程：${report.input.project}`, "", "## 场景验证明细", "", ...reportDetail(report, outputDirectory)].join("\n").trimEnd() + "\n";
}

export function developmentReportCollectionMarkdown(collection, outputDirectory) {
  const lines = ["# 代码开发验证报告", "", `- 工程：${collection.project}`, `- 验证场景数：${collection.reports.length}`, "", "## 验证结果总览", "", "| 场景 | 结果 | 构建 | 运行 | 视觉 |", "|---|---|---|---|---|"];
  for (const report of collection.reports) lines.push(`| ${cell(report.input.goal)} | ${cell(label(report.verdict.status))} | ${cell(label(report.checks.build?.status))} | ${cell(label(report.checks.runtime?.status))} | ${cell(label(report.checks.visual?.status))} |`);
  lines.push("", "## 场景验证明细");
  for (const report of collection.reports) lines.push("", `### ${cell(report.input.goal)}`, "", ...reportDetail(report, outputDirectory).map((line) => line.startsWith("### ") ? `#${line}` : line));
  return `${lines.join("\n").trimEnd()}\n`;
}

function reportKey(report) {
  return JSON.stringify([
    report.capabilityPackage.featureId,
    report.capabilityPackage.route,
    report.capabilityPackage.scenarioId,
    report.input.goal,
    report.input.target ?? null,
    report.input.module ?? null,
  ]);
}

async function readExisting(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function preserveScreenshots(report, output) {
  for (const evidence of report.evidence) {
    if (evidence.type !== "screenshot") continue;
    if (!evidence.path) {
      evidence.previewMissing = true;
      continue;
    }
    const source = isAbsolute(evidence.path) ? evidence.path : resolve(report.input.project, evidence.path);
    let bytes;
    try {
      bytes = await readFile(source);
    } catch (error) {
      if (error.code === "ENOENT") {
        evidence.previewMissing = true;
        continue;
      }
      throw error;
    }
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (evidence.sha256 && evidence.sha256.toLowerCase() !== hash)
      throw new Error(`截图内容与证据哈希不一致: ${source}`);
    const images = join(output, "evidence", "images");
    const suffix = extname(source).toLowerCase();
    if (![".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"].includes(suffix))
      throw new Error(`截图文件格式不支持 Markdown 预览: ${source}`);
    await mkdir(images, { recursive: true });
    const destination = join(images, `${hash}${suffix}`);
    await writeFile(destination, bytes);
    evidence.path = destination;
    evidence.sha256 = hash;
    delete evidence.previewMissing;
  }
}

async function renderMergedReport(report, outputDirectory) {
  const output = resolveReportOutputDirectory(outputDirectory);
  const jsonPath = join(output, "development-verification-report.json");
  const markdownPath = join(output, "development-verification-report.md");
  const incoming = report?.collectionVersion ? report.reports : [report];
  const validation = report?.collectionVersion
    ? validateDevelopmentReportCollection(report)
    : validateDevelopmentReport(report);
  if (!validation.valid) throw new Error(validation.errors.join("; "));
  const existing = await readExisting(jsonPath);
  if (existing) {
    const valid = existing.collectionVersion
      ? validateDevelopmentReportCollection(existing)
      : validateDevelopmentReport(existing);
    if (!valid.valid) throw new Error(`已有报告无效: ${valid.errors.join("; ")}`);
  }
  const project = incoming[0].input.project;
  const merged = new Map();
  for (const item of [...(existing ? (existing.collectionVersion ? existing.reports : [existing]) : []), ...incoming]) {
    const normalized = (path) => (process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path));
    if (normalized(item.input.project) !== normalized(project)) throw new Error("不能在同一报告中合并不同工程");
    merged.set(reportKey(item), structuredClone(item));
  }
  const collection = {
    collectionVersion: "1.0",
    mode: "code-development-validation",
    project,
    reports: [...merged.values()],
  };
  await mkdir(output, { recursive: true });
  for (const item of collection.reports) await preserveScreenshots(item, output);
  await writeFile(jsonPath, `${JSON.stringify(collection, null, 2)}\n`, "utf8");
  await writeFile(markdownPath, developmentReportCollectionMarkdown(collection, output), "utf8");
  return { jsonPath, markdownPath, reportCount: collection.reports.length };
}

const pendingRenders = new Map();
export async function renderDevelopmentReport(report, outputDirectory) {
  const incoming = report?.collectionVersion ? report.reports : [report];
  const featureId = incoming?.[0]?.capabilityPackage?.featureId;
  if (incoming?.some((item) => item.capabilityPackage?.featureId !== featureId))
    throw new Error("不能在同一特性目录中合并不同特性报告");
  const key = resolveFeatureOutputDirectory(outputDirectory, featureId);
  const previous = pendingRenders.get(key) ?? Promise.resolve();
  const current = previous.catch(() => {}).then(() => renderMergedReport(report, key));
  pendingRenders.set(key, current);
  try {
    return await current;
  } finally {
    if (pendingRenders.get(key) === current) pendingRenders.delete(key);
  }
}

async function main() {
  const [input, output] = process.argv.slice(2);
  if (!input) throw new Error("用法: node render-development-report.mjs <report.json> [交付目录或特性目录]");
  const result = await renderDevelopmentReport(JSON.parse(await readFile(input, "utf8")), output);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    process.stderr.write(
      `${JSON.stringify({ status: "error", error: error instanceof Error ? error.message : String(error) }, null, 2)}\n`,
    );
    process.exitCode = 2;
  });
}
