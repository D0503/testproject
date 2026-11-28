import { realpath, stat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { reject } from './http.mjs';
import { resolveReference, imageReferences } from './report-images.mjs';
const types = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp' };
const inside = (root, file) => { const relative = path.relative(root, file); return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative); };
export async function reportImage({ task, artifact, reference }) {
  if (artifact.format !== 'md') reject('只有 Markdown 报告支持截图预览');
  const root = await realpath(task.delivery), report = await realpath(artifact.path);
  if (!inside(root, report)) reject('报告路径不可访问', 403);
  const target = resolveReference(report, reference);
  if (!inside(root, target)) reject('截图路径不可访问', 403);
  const content = await readFile(report, 'utf8');
  const referenced = imageReferences(content).some((ref) => { try { return resolveReference(report, ref) === target; } catch { return false; } });
  if (!referenced) reject('报告未引用此截图', 403);
  const file = await realpath(target).catch(() => reject('截图不存在', 404));
  if (!inside(root, file)) reject('截图路径不可访问', 403);
  const type = types[path.extname(file).toLowerCase()];
  if (!type) reject('不支持的截图格式', 415);
  const info = await stat(file);
  if (!info.isFile() || info.size > 32 * 1024 * 1024) reject('截图必须为小于 32MB 的文件', 413);
  return { type, content: await readFile(file) };
}
