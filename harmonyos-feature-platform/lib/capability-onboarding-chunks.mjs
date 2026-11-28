import MarkdownIt from 'markdown-it';
import { sha256 } from './capability-onboarding-docs.mjs';

export const documentChunkVersion = 'sections-v1';
const parser = new MarkdownIt({ html: true });
function blocksOf(content) {
  const lines = [...content.matchAll(/[^\n]*(?:\n|$)/g)].filter(m => m[0]);
  const offsets = [...lines.map(m => m.index), content.length];
  const tokens = parser.parse(content, {}), spans = [], headings = [], stack = [];
  for (const [index, token] of tokens.entries()) {
    if (!token.map) continue;
    const start = offsets[token.map[0]], end = offsets[token.map[1]];
    if (token.type === 'heading_open') {
      const level = Number(token.tag.slice(1)), title = tokens[index + 1]?.content || '';
      while (stack.length && stack.at(-1).level >= level) stack.pop();
      stack.push({ level, title });
      headings.push({ level, title, offset: start, path: stack.map(h => h.title) });
    }
    let kind;
    if (['fence', 'code_block'].includes(token.type)) kind = 'code';
    else if (token.type === 'table_open') kind = 'table';
    else if (token.type === 'heading_open') kind = 'heading';
    else if (token.type === 'paragraph_open') kind = 'paragraph';
    else if (token.type === 'html_block') kind = /<table[\s>]/i.test(token.content) ? 'table' : /<pre[\s>]/i.test(token.content) ? 'code' : 'paragraph';
    if (kind) spans.push({ start, end, kind });
  }
  spans.sort((a,b) => a.start - b.start || b.end - a.end);
  const blocks = []; let cursor = 0;
  for (const span of spans) {
    if (span.start < cursor) continue;
    if (span.start > cursor) {
      if (blocks.length) blocks.at(-1).end = span.start;
      else blocks.push({ start:cursor, end:span.start, kind:'paragraph', sectionPath:[] });
    }
    blocks.push({ ...span, sectionPath: headings.filter(h => h.offset <= span.start).at(-1)?.path || [] }); cursor = span.end;
  }
  if (cursor < content.length) {
    if (blocks.length) blocks.at(-1).end = content.length;
    else blocks.push({ start:0, end:content.length, kind:'paragraph', sectionPath:[] });
  }
  return { blocks, headings };
}

function sharedContext(content, blocks, headings) {
  const outline = []; let outlineSize = 0;
  for (const h of headings) {
    const item = { title: h.title, level: h.level, offset: h.offset };
    if (outlineSize + JSON.stringify(item).length > 4000) break;
    outline.push(item); outlineSize += JSON.stringify(item).length;
  }
  const firstSection = headings.find(h => h.level > (headings[0]?.level || 0));
  const introEnd = firstSection?.offset ?? Math.min(content.length, 2000);
  const preambleLength = Math.min(introEnd, 2000);
  const candidates = []; let size = 0, omitted = 0;
  for (const block of blocks) {
    // These are source candidates, not asserted document-wide facts. Local API
    // conditions must never be promoted to global conditions by this heuristic.
    if (block.kind === 'code' || block.kind === 'heading') continue;
    if (block.start >= introEnd && !block.sectionPath.some(h => /约束|限制|前提|权限|系统能力|设备|版本|注意|说明|requirement|constraint|prerequisite|permission|version|limitation/i.test(h))) continue;
    const length = Math.min(block.end - block.start, 700);
    const candidate = { offset: block.start, quote: content.slice(block.start, block.start + length), sectionPath: block.sectionPath, truncated: length < block.end - block.start };
    if (size + JSON.stringify(candidate).length > 3500) { omitted++; continue; }
    candidates.push(candidate); size += JSON.stringify(candidate).length;
  }
  return { outline, omittedOutlineEntries: headings.length - outline.length,
    preamble: { offset: 0, text: content.slice(0, preambleLength), truncated: preambleLength < introEnd },
    globalConstraintCandidates: candidates, omittedConstraintCandidates: omitted,
    constraintScope: 'Source candidates only. Determine applicability from evidence; do not assume every candidate applies to the whole document.' };
}

export function documentChunks(page, chunkSize = 24000, batchSize = 48000) {
  const content = page.content;
  if (typeof content !== 'string' || !content.length) throw new Error('章节分片需要完整正文：' + page.url);
  if (!Number.isInteger(chunkSize) || chunkSize < 1 || !Number.isInteger(batchSize) || batchSize < chunkSize) throw new Error('分片预算无效');
  const { blocks, headings } = blocksOf(content), documentContext = sharedContext(content, blocks, headings);
  // Section units are preferred over paragraph boundaries; protected blocks are atomic.
  const sections = [];
  for (const block of blocks) {
    if (!sections.length || block.kind === 'heading') sections.push([]);
    sections.at(-1).push(block);
  }
  const units = [];
  for (const section of sections) {
    if (section.at(-1).end - section[0].start <= chunkSize) { units.push({ start: section[0].start, end: section.at(-1).end }); continue; }
    for (const block of section) {
      if (['code', 'table'].includes(block.kind)) {
        if (block.end - block.start > batchSize) throw new Error(`文档的单个${block.kind === 'code' ? '代码块' : '表格'}超过单批正文上限，已保留完整快照，不能安全切分：${page.url}（位置 ${block.start}）`);
        units.push(block); continue;
      }
      for (let start = block.start; start < block.end;) {
        let end = Math.min(block.end, start + chunkSize);
        if (end < block.end) {
          const text = content.slice(start, end), boundary = Math.max(text.lastIndexOf('\n'), text.lastIndexOf('。'), text.lastIndexOf('. '), text.lastIndexOf('；'));
          if (boundary >= chunkSize / 2) end = start + boundary + 1;
          // Do not split UTF-16 surrogate pairs on the unavoidable long-paragraph fallback.
          if (end > start + 1 && /[\uD800-\uDBFF]/.test(content[end - 1]) && /[\uDC00-\uDFFF]/.test(content[end])) end--;
        }
        units.push({ start, end, continuation: start !== block.start || end !== block.end }); start = end;
      }
    }
  }
  const ranges = []; let current;
  for (const unit of units) {
    if (current && unit.end - current.start <= chunkSize) { current.end = unit.end; current.continuation ||= unit.continuation; }
    else { current = { ...unit }; ranges.push(current); }
  }
  return ranges.map((range, index) => {
    const sections = headings.filter(h => h.offset <= range.start || h.offset < range.end);
    const active = headings.filter(h => h.offset <= range.start).at(-1);
    return { id: `doc-${sha256(page.url).slice(0, 20)}:${range.start}`, url: page.url, title: page.title,
      offset: range.start, totalLength: content.length, length: range.end - range.start,
      content: content.slice(range.start, range.end), chunkVersion: documentChunkVersion, partIndex: index, partCount: ranges.length,
      sectionPath: active?.path || headings.find(h => h.offset < range.end)?.path || [],
      sections: sections.filter(h => h.offset >= range.start).map(h => ({ title: h.title, level: h.level, offset: h.offset })),
      documentContext,
      contextBefore: content.slice(Math.max(0, range.start - 400), range.start),
      contextAfter: content.slice(range.end, Math.min(content.length, range.end + 400)),
      splitReason: range.continuation ? 'oversized-paragraph' : 'section-or-block-boundary' };
  });
}

export function documentBatches(pages, chunkSize = 24000, batchSize = 48000) {
  const batches = []; let batch = [], size = 0;
  for (const page of pages) for (const part of documentChunks(page, chunkSize, batchSize)) {
    const weight = JSON.stringify(part).length;
    if (batch.length && size + weight > batchSize) { batches.push(batch); batch = []; size = 0; }
    // A protected block may exceed the usual chunk target, but never body budget.
    if (weight > batchSize + 12000) throw new Error('单个完整结构与上下文超过安全输入预算：' + page.url);
    batch.push(part); size += weight;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

export function updateGlobalConstraints(previous, incoming, content) {
  if (incoming == null) incoming = [];
  if (!Array.isArray(incoming) || incoming.length > 64) throw new Error('全篇约束须为有来源依据的数组');
  const result = new Map(previous.map(c => [c.offset + ':' + c.quote, c]));
  for (const item of incoming) {
    if (!item || typeof item.text !== 'string' || !item.text.trim() || item.text.length > 1000 ||
      typeof item.quote !== 'string' || !item.quote || item.quote.length > 1500) throw new Error('全篇约束缺少可定位的原文依据');
    let offset = item.offset;
    if (!Number.isInteger(offset) || offset < 0 || content.slice(offset, offset + item.quote.length) !== item.quote) {
      offset = content.indexOf(item.quote);
      if (offset < 0 || content.indexOf(item.quote, offset + 1) !== -1) throw new Error('全篇约束引文缺失或位置不唯一，请给出准确offset');
    }
    result.set(offset + ':' + item.quote, { text: item.text, offset, quote: item.quote });
  }
  if (result.size > 64) throw new Error('全篇约束超过64项，需合并同义约束后重试');
  const constraints = [...result.values()];
  if (JSON.stringify(constraints).length > 16000) throw new Error('全篇约束上下文过长，请合并同义约束并缩短引文');
  return constraints;
}
