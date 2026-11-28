import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { writeFile, readFile, unlink } from 'node:fs/promises';
import { reject } from '../http.mjs';
import {MAX_DOCUMENT_BYTES, DOCUMENT_SIZE_LABEL} from '../../engine/scripts/lib/document-limits.mjs';
export function createUploadsService({ store, dataRoot }) {
  return {
    async save(rawName, content) {
      let name;
      try {
        name = decodeURIComponent(rawName || '');
      } catch {
        reject('文件名无效');
      }
      if (
        !name ||
        name.length > 200 ||
        /[\\/\x00-\x1f]/.test(name) ||
        !['.md', '.markdown', '.txt', '.html', '.htm'].includes(path.extname(name).toLowerCase())
      )
        reject('仅支持 Markdown、TXT 和 HTML 文档');
      if (!Buffer.isBuffer(content) || !content.length) reject('文档内容为空');
      if (content.length > MAX_DOCUMENT_BYTES) reject('单个审查文档不能超过 ' + DOCUMENT_SIZE_LABEL, 413);
      const metadata = { id: randomUUID(), name, size: content.length, createdAt: new Date().toISOString() };
      const filename = path.join(dataRoot, 'uploads', metadata.id);
      await writeFile(filename, content, { flag: 'wx', mode: 0o600 });
      try {
        await store.update((state) => state.uploads.push(metadata));
      } catch (error) {
        await unlink(filename).catch(() => {});
        throw error;
      }
      return metadata;
    },
    async read(id) {
      const upload = store.read().uploads.find((item) => item.id === id);
      if (!upload) reject('上传资料不存在', 404);
      return { ...upload, content: await readFile(path.join(dataRoot, 'uploads', upload.id)) };
    },
  };
}
