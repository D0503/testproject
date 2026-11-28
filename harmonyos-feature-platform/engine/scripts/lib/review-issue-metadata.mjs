import { ISSUE_DIMENSIONS, officialIssueUrl } from './issue-record.mjs';

export function reviewDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

// 日期和初始跟踪状态由平台登记；技术分类及结论由模型给出。
export function registerReviewIssues(report, date = reviewDate()) {
  report.reviewDate = date;
  report.issueTrackingPolicy = 'initial-unfixed-v1';
  const errors = [];
  for (const [index, finding] of (report.findings || []).entries()) {
    if (!finding || typeof finding !== 'object') continue;
    const issue = finding.issue && typeof finding.issue === 'object' && !Array.isArray(finding.issue) ? finding.issue : {};
    if (!ISSUE_DIMENSIONS.includes(issue.dimension)) errors.push(`findings[${index}].issue.dimension 必须由模型判断为完整性、清晰性、准确性或规范性`);
    const source = report.sourceIntegrity?.items?.find(item => item.source === finding.location?.source);
    finding.issue = { ...issue, discoveredAt: date, severity: finding.severity,
      officialFix: { status: '未修复', recordedAt: date, recordType: 'initial_review',
        basis: '本次审查初始登记为未修复',
        officialUrl: officialIssueUrl(issue.officialUrl) || officialIssueUrl(finding.location?.source) || officialIssueUrl(source?.officialUrl) } };
  }
  return errors;
}

export function reviewIssueRecordLines(issue = {}, date = reviewDate()) {
  return [
    `- 发现日期：${date}`,
    '- 官网修复状态：未修复',
    `- 状态记录日期：${date}`,
    `- 维度：${issue.dimension || '未提供分类'}`,
  ];
}
