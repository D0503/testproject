import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseMarkdown } from './document-parser.mjs';
import {validateAndRepairPng} from './png-integrity.mjs';
const MAX_BYTES = 10 * 1024 * 1024;
// Only the official documentation CDN; never fetch arbitrary URLs embedded in input.
export async function captureSnapshotMedia(markdown, root, fetcher = fetch) {
  const media = [];
  for (const { url, alt, line } of parseMarkdown(markdown).images) {
    if (media.some(item => item.url === url)) continue;
    const item = { url, alt, line, status: 'unavailable' };
    media.push(item);
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' || parsed.hostname !== 'contentcenter-vali-drcn.dbankcdn.cn' || parsed.port || parsed.username || parsed.password)
        throw new Error('图片不在官方媒体允许范围内');
      const response = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(20000) });
      const mime = response.headers.get('content-type')?.split(';')[0];
      if (mime === 'image/gif') {
        await response.body?.cancel();
        throw new Error('按用户偏好跳过 GIF 动图，不发送给模型；动效相关内容未核验');
      }
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }[mime];
      if (!response.ok || !ext) throw new Error('图片响应失败或格式不支持');
      const reader = response.body.getReader();
      const chunks = []; let size = 0;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > MAX_BYTES) throw new Error('图片超过10MB限制');
          chunks.push(Buffer.from(value));
        }
      } finally { await reader.cancel(); }
      let bytes = Buffer.concat(chunks);
      if (bytes.toString('ascii',0,3)==='GIF') throw new Error('按用户偏好跳过 GIF 动图');
      if (mime === 'image/png') {
        const validated=validateAndRepairPng(bytes);
        if(validated.repaired) {
          const originalLocalPath=`media-originals/${validated.originalSha256}.png`;
          await mkdir(join(root,'media-originals'),{recursive:true});
          await writeFile(join(root,originalLocalPath),bytes);
          Object.assign(item,{originalLocalPath,originalSha256:validated.originalSha256,
            repair:{removedChunks:validated.removedChunks,pixelDataSha256:validated.pixelDataSha256}});
          bytes=validated.bytes;
        }
      }
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const localPath = `media/${sha256}.${ext}`;
      await mkdir(join(root, 'media'), { recursive: true });
      await writeFile(join(root, localPath), bytes);
      Object.assign(item, { status: 'captured', localPath, sha256, bytes: bytes.length, mime });
    } catch (error) { item.reason = error.message; }
  }
  for (const item of media) if (item.status === 'captured') markdown = markdown.replaceAll(`<${item.url}>`, `<${item.localPath}>`).replaceAll(`](${item.url}`, `](${item.localPath}`);
  return { markdown, media };
}
