import path from 'node:path';
import { fileURLToPath } from 'node:url';
import MarkdownIt from 'markdown-it';
import { reject } from './http.mjs';

const md = new MarkdownIt({ html: true });
const srcAttribute = /(\s+src\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
export const externalImage = reference => /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(reference) &&
  !/^file:/i.test(reference) && !/^[a-z]:[\\/]/i.test(reference);

// JSON reports contain prose (warnings, claims, quotes) with image URLs too.
// Only path-bearing fields declare assets; do not infer files from prose.
const imageFields = new Set(['image', 'images', 'imagepath', 'imagepaths', 'imageurl', 'imageuri',
  'screenshot', 'screenshots', 'screenshotpath', 'screenshotpaths', 'src', 'source',
  'path', 'filepath', 'file', 'localpath', 'localfile', 'relativepath', 'url', 'uri', 'media', 'assets']);
export function mapJsonImageReferences(value, rewrite, field = '') {
  if (typeof value === 'string') {
    if (imageFields.has(field.toLowerCase()) && /\.(png|jpe?g|webp|gif|bmp)(?:[?#]|$)/i.test(value) &&
        !externalImage(value) && !/[\r\n]/.test(value) &&
        (/^file:/i.test(value) || !/(?:https?:)?\/\//i.test(value))) return rewrite(value);
    return value;
  }
  if (Array.isArray(value)) return value.map(item => mapJsonImageReferences(item, rewrite, field));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .map(([key, item]) => [key, mapJsonImageReferences(item, rewrite, key)]));
  return value;
}

export function resolveReference(report, reference) {
  if (typeof reference !== 'string' || !reference || reference.length > 4096 || reference.includes('\0')) reject('截图路径无效');
  if (/^file:/i.test(reference)) { try { return fileURLToPath(reference); } catch { reject('截图路径无效'); } }
  if (externalImage(reference)) reject('不支持此截图地址');
  let decoded;
  try { decoded = decodeURIComponent(reference.split(/[?#]/)[0]); } catch { reject('截图路径编码无效'); }
  if (decoded.includes('\0')) reject('截图路径无效');
  return path.resolve(path.dirname(report), decoded);
}

export function imageReferences(content) {
  const references = [];
  function visit(tokens) {
    for (const token of tokens) {
      if (token.type === 'image') references.push(token.attrGet('src'));
      if (token.type === 'html_block' || token.type === 'html_inline') {
        for (const tag of token.content.matchAll(/<img\b[^>]*>/gi)) {
          const match = tag[0].match(srcAttribute);
          if (match) references.push(md.utils.unescapeAll(match[2] ?? match[3] ?? match[4]));
        }
      }
      if (token.children) visit(token.children);
    }
  }
  visit(md.parse(content, {}));
  return references;
}

// Record source spans while the existing parser recognizes images. This keeps
// nested labels, balanced parentheses and inline code under one grammar.
const sourceParser = new MarkdownIt({html:true});
for (const name of ['image', 'html_inline']) {
  const rule = sourceParser.inline.ruler.getRules('').find(rule => rule.name === name);
  sourceParser.inline.ruler.at(name, (state, silent) => {
    const start = state.pos, outer = state.src === state.env.imageSource;
    const matched = rule(state, silent);
    if (!matched || silent || !outer) return matched;
    const token = state.tokens.at(-1);
    let replacement;
    if (name === 'image') {
      const target = state.env.rewriteImage(token.attrGet('src'));
      if (target) {
        const title = token.attrGet('title');
        replacement = `![${token.content}](<${target}>${title ? ' "' + title.replace(/["\\]/g, '\\$&') + '"' : ''})`;
      }
    } else if (/^<img\b/i.test(token.content)) {
      replacement = token.content.replace(srcAttribute, (original, prefix, double, single, bare) => {
        const target = state.env.rewriteImage(md.utils.unescapeAll(double ?? single ?? bare));
        return target ? `${prefix}"${md.utils.escapeHtml(target)}"` : original;
      });
    }
    if (replacement) state.env.imageEdits.push({start, end:state.pos, replacement});
    return matched;
  });
}

// Preserve surrounding Markdown and HTML; reference images become inline
// images so their definitions (including definitions inside quotes) need no edit.
export function rewriteImageReferences(content, rewrite) {
  const env = {}, tokens = md.parse(content, env);
  const replace = source => {
    const context = {...env, imageSource:source, rewriteImage:rewrite, imageEdits:[]};
    sourceParser.inline.parse(source, sourceParser, context, []);
    for (const edit of context.imageEdits.sort((a,b) => b.start-a.start))
      source = source.slice(0,edit.start) + edit.replacement + source.slice(edit.end);
    return source;
  };
  const lineOffsets = [0], parts = [];
  for (const match of content.matchAll(/\n/g)) lineOffsets.push(match.index + 1);
  let offset = 0;
  for (const token of tokens) {
    if (!['fence', 'code_block'].includes(token.type) || !token.map) continue;
    const start = lineOffsets[token.map[0]], end = lineOffsets[token.map[1]] ?? content.length;
    if (start < offset) continue;
    parts.push(replace(content.slice(offset, start)), content.slice(start, end));
    offset = end;
  }
  parts.push(replace(content.slice(offset)));
  return parts.join('');
}
