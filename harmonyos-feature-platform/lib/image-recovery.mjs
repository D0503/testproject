import {readFile,realpath,stat} from 'node:fs/promises';
import path from 'node:path';
import {validateAndRepairPng} from '../engine/scripts/lib/png-integrity.mjs';

// Only trust an explicitly named absolute PNG in the error, never guess from the
// most recently read image or access files outside this run's authorized roots.
const description = text => text.replace(/["']\/[^"'\r\n]+["']|\/[^\s"'<>]+/g,'');
export async function inspectImageFailure(message, roots) {
  const text=String(message || '');
  if (!/\bimage\b|图片/i.test(description(text))) return null;
  const matches=[...text.matchAll(/(?:["'](\/[^"'\r\n]+\.png)["']|(\/[^\s"'<>]+\.png))(?=$|[\s"':,;!?])/gi)]
    .map(match=>match[1] || match[2]);
  if (matches.length !== 1) return {status:'unknown'};
  let file, bytes;
  try {
    file=await realpath(matches[0]);
    const allowed=(await Promise.all(roots.filter(Boolean).map(root=>realpath(root)))).some(root=>{
      const rel=path.relative(root,file);
      return rel!=='' && rel!=='..' && !rel.startsWith('..'+path.sep) && !path.isAbsolute(rel);
    });
    if (!allowed) return {status:'unknown'};
    const info=await stat(file);
    if (!info.isFile()) return {status:'unknown'};
    if (info.size===0 || info.size>10*1024*1024) return {status:'invalid',file,reportedPath:matches[0]};
    bytes=await readFile(file);
  } catch {
    // Missing or inaccessible files do not prove which attachment was sent.
    return {status:'unknown'};
  }
  try {
    const checked=validateAndRepairPng(bytes);
    // Do not silently substitute the repaired bytes for the original attachment.
    return {status:checked.repaired?'invalid':'valid',file,reportedPath:matches[0]};
  } catch {
    return {status:'invalid',file,reportedPath:matches[0]};
  }
}
export function temporaryImageFailure(message) {
  const text=String(message || '');
  return /\bimage\b|图片/i.test(description(text)) && !/invalid|unsupported|decode|损坏|不支持|解码/i.test(text) &&
    /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|socket hang up|\b(?:502|503|504)\b|timed?\s*out|timeout|连接中断|暂时不可用|超时/i.test(text);
}
