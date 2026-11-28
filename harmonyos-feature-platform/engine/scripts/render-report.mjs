#!/usr/bin/env node
import { reviewIssueRecordLines, reviewDate } from './lib/review-issue-metadata.mjs';

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { validateReport } from "./validate-report.mjs";
import { officialIssueUrl } from "./lib/issue-record.mjs";
import { resolveFeatureOutputDirectory } from "./lib/report-output.mjs";

import { STRUCTURE_CHECKS, LEGACY_STRUCTURE_CHECKS } from "./lib/review-structure.mjs";

function escapeCell(value) {
  return String(value ?? "—")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, "<br>");
}

function mdLink(value, label = value) {
  if (/^https:\/\//i.test(value)) return `[${escapeCell(label).replace(/[[\]]/g, "")}](${value})`;
  return `\`${String(value).replace(/`/g, "\\`")}\``;
}

function internalScopeText(scope) {
  const labels = {
    version: "版本",
    mode: "模式",
    component: "组件",
    condition: "条件",
    environment: "环境",
    lifecycle: "生命周期",
  };
  return Object.entries(labels)
    .map(([key, label]) => `${label}=${scope[key] ?? "未限定"}`)
    .join("；");
}

const SEVERITY_ORDER = new Map(
  ["Blocker", "High", "Medium", "Low", "Suggestion"].map((severity, index) => [severity, index]),
);

export function sortFindingsBySeverity(findings) {
  return findings
    .map((finding, index) => ({ finding, index }))
    .sort(
      (left, right) =>
        (SEVERITY_ORDER.get(left.finding.severity) ?? Number.MAX_SAFE_INTEGER) -
          (SEVERITY_ORDER.get(right.finding.severity) ?? Number.MAX_SAFE_INTEGER) || left.index - right.index,
    )
    .map((item) => item.finding);
}

// 仅替换叙述中的独立简称；URL、代码和原文引文保持原样。
export function documentDisplayText(value, report) {
  if (typeof value !== 'string') return value;
  const practices = (report.reviewScope?.documents || []).filter(doc => {
    try { return /\/bpta-[^/]+$/.test(new URL(doc.url || doc.source).pathname); } catch { return false; }
  });
  const title = practices.length === 1 && practices[0].title ? practices[0].title : '实践文档';
  const label = title === '实践文档' ? title : `《${title.replace(/^《|》$/g, '')}》`;
  return value.split(/(```[\s\S]*?```|`[^`]*`|https?:\/\/[^\s)<>]+)/g)
    .map((part, index) => index % 2 ? part : part.replace(/(?<![\w/.-])bpta(?![\w/.-])/gi, label)).join('');
}

export function renderMarkdown(report) {
  const display = value => documentDisplayText(value, report);
  const lines = [
    "# HarmonyOS 文档质量审查报告",
    "",
    `- 结论：${report.verdict.label}`,
    `- 总分：${report.verdict.score ?? "证据不足，未评分"}`,
    `- 接入门禁：\`${report.integrationGate}\``,
    `- 审查来源数：${report.input.reviewedSources}`,
    "",
    display(report.verdict.summary),
  ];
  if (report.reviewScope) {
    const documents = report.reviewScope.documents || [];
    const included = documents.filter(doc => doc.status === 'included');
    const missing = documents.filter(doc => doc.status !== 'included');
    lines.push("", "## 实际审查范围", "", `已纳入 ${included.length} 篇：` + included.map(doc => mdLink(doc.url || doc.source || doc.title, doc.title || doc.roleLabel || '文档')).join('、') + '。');
    if (missing.length) lines.push("", '未取得，未纳入审查：' + missing.map(doc => mdLink(doc.url || doc.source || doc.title, doc.title || '文档')).join('、') + '。');
  }
  if (report.reviewCoverage?.verified !== undefined) {
    const c = report.reviewCoverage;
    lines.push('', '技术核验覆盖：已核验 ' + c.verified + ' 项；发现差异 ' + c.mismatched + ' 项；排除 ' + c.excluded +
      ' 项；待核 ' + c.reviewedPending + ' 项；未审查 ' + c.unreviewed + ' 项。', '', c.conclusionLimit);
  }
  if (report.structureReview) {
    const summary = report.structureReview;
    const labels = new Map(summary.version === '1.0' ? LEGACY_STRUCTURE_CHECKS : STRUCTURE_CHECKS);
    const statuses = { checked: '已检查', not_applicable: '不适用', limited: '未充分检查' };
    lines.push('', '## 文档框架与结构审查', '', escapeCell(display(summary.scope)), '',
      '随文检查覆盖记录；已检查不表示无问题或穷尽覆盖。', '',
      '| 检查类 | 处理情况 | 结论或限制 | 关联项 |', '|---|---|---|---|');
    for (const item of summary.checks || []) lines.push(`| ${escapeCell(labels.get(item.id) || item.id)} | ${escapeCell(statuses[item.status] || item.status)} | ${escapeCell(display(item.note))} | ${escapeCell([...(item.findingRefs || []), ...(item.pendingRefs || [])].join('、'))} |`);
  }
  lines.push("", "## 维度评分", "", "| 维度 | 权重 | 得分 | 说明 |", "|---|---:|---:|---|");
  for (const item of report.dimensions)
    lines.push(`| ${escapeCell(item.name)} | ${item.weight} | ${item.score ?? "—"} | ${escapeCell(display(item.notes))} |`);

  const orderedFindings = sortFindingsBySeverity(report.findings);
  lines.push("", "## Findings", "");
  if (!orderedFindings.length) lines.push(report.reviewCompletion && report.reviewCompletion.status !== 'completed'
    ? '已检查范围内暂无已记录问题；审查尚未完成，不能据此认定全部资料无问题。' : '未发现问题。');
  else lines.push("以下问题按严重度从高到低排列；同一严重度保持原始顺序。", "");
  for (const finding of orderedFindings) {
    const issue = finding.issue ?? {};
    const mappedSource = report.sourceIntegrity.items.find((item) => item.source === finding.location.source);
    const officialSource =
      officialIssueUrl(issue.officialUrl) ??
      officialIssueUrl(finding.location.source) ??
      officialIssueUrl(mappedSource?.officialUrl);
    lines.push(
      `### ${finding.id} · ${display(finding.title)}`,
      "",
      "- 验证方式：文档审视",
      ...reviewIssueRecordLines(issue, report.reviewDate || reviewDate()),
      `- 状态 / 严重度 / 置信度：\`${finding.status}\` / \`${finding.severity}\` / \`${finding.confidence}\``,
      `- 位置：${officialSource ? mdLink(officialSource) : "官网链接待补充"} · ${finding.location.section}${finding.location.line ? `:${finding.location.line}` : ""}`,
      ...(!officialSource ? [`- 原始文档位置：${mdLink(finding.location.source)}`] : []),
      `- 原文：${finding.location.quote}`,
      `- 被检验主张：${display(finding.claim)}`,
      `- 证据：${finding.evidenceRefs.map((item) => `\`${item}\``).join("、")}`,
      "",
      display(finding.analysis),
      "",
      `影响：${display(finding.impact)}`,
      "",
      `建议：${display(finding.recommendation)}`,
    );
    if (finding.internalConflict) {
      lines.push(
        `- 内部冲突主题：${finding.internalConflict.subject}`,
        `- 原子命题 A（${finding.internalConflict.left.evidenceRef}）：${finding.internalConflict.left.statement} → ${finding.internalConflict.left.outcome}`,
        `- 原子命题 B（${finding.internalConflict.right.evidenceRef}）：${finding.internalConflict.right.statement} → ${finding.internalConflict.right.outcome}`,
        `- 共同作用域：${internalScopeText(finding.internalConflict.left.scope)}`,
        `- 互斥原因：${finding.internalConflict.incompatibility}`,
      );
    }
    if (finding.suggestedRewrite) lines.push("", `建议改写：${finding.suggestedRewrite}`);
    lines.push("");
  }

  lines.push("## 待确认项", "");
  const pendingItems = report.pendingVerifications.filter(item => item.id !== 'PV-COVERAGE' || !report.reviewCoverage || report.reviewCoverage.criticalPending || report.reviewScope?.missing);
  if (!pendingItems.length) lines.push("无关键或独立待确认事项。");
  else {
    lines.push("| ID | 优先级 | 主张 | 原因 | 所需证据 |", "|---|---|---|---|---|");
    for (const item of pendingItems) {
      if (item.id === 'PV-COVERAGE' && report.reviewCoverage) {
        const coverage = report.reviewCoverage;
        lines.push(`| ${escapeCell(item.id)} | ${escapeCell(item.priority)} | 关键覆盖缺口 | 未复核 ${coverage.unreviewed ?? '历史未区分'} 项；已复核待核 ${coverage.reviewedPending ?? '历史未区分'} 项；未解决关键项 ${coverage.criticalPending ?? 0} 项；未取得文档 ${report.reviewScope?.missing ?? 0} 篇 | 补充关键项依据或缺失文档；完整清单见 JSON |`);
        continue;
      }
      lines.push(
        `| ${escapeCell(item.id)} | ${escapeCell(item.priority)} | ${escapeCell(display(item.claim))} | ${escapeCell(display(item.reason))} | ${escapeCell(display(item.requiredEvidence))} |`,
      );
    }
  }

  const referenced = new Set(report.findings.flatMap(item => item.evidenceRefs || []));
  lines.push("", "## 证据索引", "", "列出问题引用的证据；完整证据记录、版本及抓取时间见 review-report.json 的 evidence。", "", "| ID | 来源 | 定位 |", "|---|---|---|");
  const sourceNames = new Map((report.reviewScope?.documents || []).flatMap(doc => [doc.url, doc.source].filter(Boolean).map(source => [source, doc.title || doc.roleLabel])));
  for (const item of report.evidence.filter(item => referenced.has(item.id))) {
    let label = sourceNames.get(item.source);
    if (!label) { try { label = decodeURIComponent(new URL(item.source).pathname.split('/').filter(Boolean).at(-1)); } catch { label = '来源'; } }
    lines.push(`| ${item.id} | ${mdLink(item.source, label || '来源')} | ${escapeCell(item.locator)} |`);
  }
  return `${lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()}\n`;
}

export function resolveReviewOutputDirectory(deliveryRoot, featureId) {
  if (typeof featureId !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(featureId))
    throw new Error("特性 ID 必须是小写字母、数字和连字符组成的非空标识");
  return resolveFeatureOutputDirectory(deliveryRoot, featureId);
}

export async function renderReport(report, deliveryRoot, featureId) {
  const validation = validateReport(report);
  if (!validation.valid) throw new Error(`报告校验失败:\n- ${validation.errors.join("\n- ")}`);
  return renderValidatedReport(report, deliveryRoot, featureId);
}

// 平台内部使用：输入已经通过 evidence 校验并由检查点保护；独立入口仍先校验。
export async function renderValidatedReport(report, deliveryRoot, featureId) {
  const orderedReport = { ...report, findings: sortFindingsBySeverity(report.findings) };
  const output = resolveReviewOutputDirectory(deliveryRoot, featureId);
  await mkdir(output, { recursive: true });
  const jsonPath = join(output, "review-report.json");
  const markdownPath = join(output, "review-report.md");
  await writeFile(jsonPath, `${JSON.stringify(orderedReport, null, 2)}\n`, "utf8");
  await writeFile(markdownPath, renderMarkdown(orderedReport), "utf8");
  return { jsonPath, markdownPath };
}

async function main() {
  const [input, ...args] = process.argv.slice(2);
  let output;
  let featureId;
  for (let index = 0; index < args.length; index++) {
    const token = args[index];
    if (token === "--feature" && args[index + 1] && !args[index + 1].startsWith("--")) featureId = args[++index];
    else if (!token.startsWith("--") && output === undefined) output = token;
    else throw new Error(`未知或不完整参数: ${token}`);
  }
  if (!input || !featureId)
    throw new Error("用法: node render-report.mjs <review-report.json> [交付目录] --feature <特性ID>");
  const report = JSON.parse(await readFile(input, "utf8"));
  const result = await renderReport(report, output, featureId);
  process.stdout.write(`${JSON.stringify({ status: "rendered", ...result })}\n`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    process.stderr.write(
      `${JSON.stringify({ status: "error", error: error instanceof Error ? error.message : String(error) }, null, 2)}\n`,
    );
    process.exitCode = 2;
  });
}
