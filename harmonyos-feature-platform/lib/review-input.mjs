import {access, readFile, readdir, realpath, stat} from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {MAX_DOCUMENT_BYTES, DOCUMENT_SIZE_LABEL, REVIEW_DOCUMENT_EXTENSIONS} from '../engine/scripts/lib/document-limits.mjs';

export async function checkReviewInputSize(input) {
  const checkFile = async file => {
    const info = await stat(file);
    if (!info.isFile()) throw new Error('资料不是普通文件：' + file);
    if (info.size > MAX_DOCUMENT_BYTES) throw new Error(`单个审查文档不能超过 ${DOCUMENT_SIZE_LABEL}：${file}`);
    await access(file, constants.R_OK);
  };
  const info = await stat(input);
  if (!info.isDirectory()) return checkFile(input);
  const root = await realpath(input);
  const manifest = path.join(root, 'source-manifest.json');
  let manifestExists;
  try { await stat(manifest); manifestExists = true; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (manifestExists) {
    await checkFile(manifest);
    const index = JSON.parse(await readFile(manifest, 'utf8'));
    if (!Array.isArray(index.snapshots)) throw new Error('资料清单缺少 snapshots 数组');
    for (const item of index.snapshots) {
      if (typeof item?.localPath !== 'string') throw new Error('资料清单缺少 localPath');
      const file = await realpath(path.resolve(root, item.localPath));
      const relative = path.relative(root, file);
      if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
        throw new Error('资料清单路径超出文档目录');
      await checkFile(file);
    }
    return;
  }
  // Match prepare-review: only supported files directly in a plain directory.
  for (const entry of await readdir(root, {withFileTypes:true}))
    if (entry.isFile() && REVIEW_DOCUMENT_EXTENSIONS.includes(path.extname(entry.name).toLowerCase()))
      await checkFile(path.join(root, entry.name));
}
