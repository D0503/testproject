import { $, esc, icon } from './ui.js';
export function showChecks(result) {
  const rows = result.checks
    .map(
      (c) =>
        `<div class="meta-row"><strong>${esc(c.name)} · ${{ ok: '通过', warning: '提示', error: '阻断' }[c.status]}</strong><p>${esc(c.message)}</p></div>`,
    )
    .join('');
  $('#reportDialog').innerHTML =
    `<div class="dialog-head"><h2 id="reportTitle">运行前检查 · ${result.ok ? '可以运行' : '需要修复'}</h2>` +
    `<button class="close" data-close="reportDialog" aria-label="关闭">${icon('close')}</button></div>` +
    `<div class="panel-body">${rows}</div>`;
  $('#reportDialog').showModal();
}
export { renderMarkdown as markdown } from './markdown-renderer.js';

// JSON 报告预览：格式化 + 语法着色；超长时前 600 行直出，其余折叠。
const PREVIEW_LINES = 600;
function highlightJson(pretty) {
  // 先按 JSON 词法分词、逐段转义，避免整体转义破坏引号匹配。
  return pretty.replace(
    /("(?:\\u[\da-fA-F]{4}|\\[^u]|[^\\"])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
    (match, string, colon, literal) => {
      if (string)
        return colon ? `<span class="j-key">${esc(string)}</span>${colon}` : `<span class="j-str">${esc(string)}</span>`;
      if (literal) return `<span class="j-lit">${literal}</span>`;
      return `<span class="j-num">${match}</span>`;
    },
  );
}
export function jsonView(text) {
  let pretty;
  try {
    pretty = JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return `<pre class="report-sheet" style="white-space:pre-wrap">${esc(text)}</pre>`;
  }
  const lines = pretty.split('\n');
  const head = `<pre class="json-view">${highlightJson(lines.slice(0, PREVIEW_LINES).join('\n'))}</pre>`;
  if (lines.length <= PREVIEW_LINES) return head;
  return (
    head +
    `<details class="json-more"><summary>展开剩余 ${lines.length - PREVIEW_LINES} 行（共 ${lines.length} 行）</summary>` +
    `<pre class="json-view">${highlightJson(lines.slice(PREVIEW_LINES).join('\n'))}</pre></details>`
  );
}
