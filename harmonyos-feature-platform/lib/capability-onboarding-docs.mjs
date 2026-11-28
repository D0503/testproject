import MarkdownIt from 'markdown-it';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, mkdir, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { validateOfficialPageUrl } from '../engine/scripts/lib/official-url.mjs';
const exec = promisify(execFile);
export const sha256 = (value) => createHash('sha256').update(value).digest('hex');

export function onboardingUrl(value, base) {
  const url = new URL(value, base);
  const normalized = validateOfficialPageUrl(url.toString());
  if (!/^\/consumer\/[a-z-]+\/doc\//i.test(url.pathname)) throw new Error('请提供华为开发者官网的具体文档链接');
  if (/\.(?:png|jpe?g|webp|gif|svg|pdf|zip|mp4|js|css)$/i.test(url.pathname)) throw new Error('请提供官网文档页面而非资源文件');
  return normalized;
}
const linkParser = new MarkdownIt({ html: true });
export function documentLinks(markdown, base) {
  const urls = new Set();
  const add = value => { try { urls.add(onboardingUrl(value, base)); } catch { /* Assets, navigation and non-official pages are not candidates. */ } };
  const visit = tokens => {
    for (const token of tokens) {
      if (token.type === 'link_open') add(token.attrGet('href'));
      if (token.type === 'html_inline' || token.type === 'html_block') {
        for (const match of token.content.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi))
          add(linkParser.utils.unescapeAll(match[1] ?? match[2] ?? match[3]));
      }
      if (token.children) visit(token.children);
    }
  };
  visit(linkParser.parse(markdown, {}));
  urls.delete(base);
  return [...urls];
}
// Capture rendered link labels and local source context, including relative/reference links.
export function documentLinkDetails(markdown, base) {
  const details = new Map();
  const add = (href, title, context) => {
    try {
      const url = onboardingUrl(href, base);
      if (url !== base && !details.has(url)) details.set(url, { url, title: String(title || '').trim().slice(0, 300), context: context.slice(0, 1000) });
    } catch { /* Non-document links are not candidates. */ }
  };
  const visit = tokens => {
    for (const token of tokens) {
      if (token.children) {
        for (let i = 0; i < token.children.length; i++) {
          const link = token.children[i];
          if (link.type !== 'link_open') continue;
          let title = '';
          for (let j = i + 1; j < token.children.length && token.children[j].type !== 'link_close'; j++) title += token.children[j].content || '';
          add(link.attrGet('href'), title, token.content);
        }
        visit(token.children);
      }
      if (token.type === 'html_inline' || token.type === 'html_block') {
        for (const match of token.content.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi))
          add(linkParser.utils.unescapeAll(match[1] ?? match[2] ?? match[3]), match[4].replace(/<[^>]*>/g, ''), token.content);
      }
    }
  };
  visit(linkParser.parse(markdown, {}));
  // Inline HTML anchors are split into separate open/text/close tokens.
  for (const match of markdown.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi))
    add(linkParser.utils.unescapeAll(match[1] ?? match[2] ?? match[3]), linkParser.utils.unescapeAll(match[4].replace(/<[^>]*>/g, '')), markdown.slice(Math.max(0, match.index - 200), match.index + match[0].length + 200));
  return documentLinks(markdown, base).map(url => details.get(url) || { url, title: '', context: '' });
}
export async function fetchOnboardingDocument(url, { directory, signal }) {
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, sha256(url) + '.json');
  await rm(file, { force: true });
  const script = new URL('../engine/scripts/fetch-doc.mjs', import.meta.url).pathname;
  try {
    await exec(process.execPath, [script, url, '--output', file], { timeout: 90000, maxBuffer: 1024 * 1024, signal });
  } catch (error) {
    if (signal.aborted) throw error;
    // fetch-doc may return review_required while still providing a complete document.
    if (error.code === 'ENOENT' || error.killed) throw error;
  }
  const payload = JSON.parse(await readFile(file, 'utf8'));
  if (!payload.contentMarkdown || sha256(payload.contentMarkdown) !== payload.contentSha256) throw new Error('官网正文为空或哈希校验失败');
  if (payload.contentMarkdown.length > 600000) throw new Error('官网文档超过本次自动接入的正文上限');
  return { title: payload.title || url, content: payload.contentMarkdown, warnings: payload.warnings || [] };
}
