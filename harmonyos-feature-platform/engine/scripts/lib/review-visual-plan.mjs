import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, resolve, relative, isAbsolute } from 'node:path';

// This is an index for chapter-level reading, not a per-image finding checklist.
export async function buildVisualReviewPlan(documents, root) {
  const images = [], groups = [], byIdentity = new Map();
  let occurrences = 0;
  for (const document of documents) {
    const source = document.sourcePath ?? document.canonicalUrl ?? document.sourceUrl;
    const chapters = new Map();
    for (const image of document.images ?? []) {
      occurrences++;
      const section = [...(document.sections ?? [])].reverse().find(s => s.lineStart <= image.line);
      const chapterKey = section?.id ?? 'introduction';
      let group = chapters.get(chapterKey);
      if (!group) {
        group = { id: `VIS-${groups.length + 1}`, source, section: section?.heading ?? '文档开头', lineStart: section?.lineStart ?? 1, imageIds: [] };
        chapters.set(chapterKey, group); groups.push(group);
      }
      let identity = image.url, sha256 = null, localPath = null, unavailableReason = null;
      if (!/^[a-z][a-z0-9+.-]*:/i.test(image.url) && document.sourcePath) {
        try {
          const base = await realpath(document.reviewRoot ?? root ?? dirname(document.sourcePath));
          const target = await realpath(resolve(dirname(document.sourcePath), decodeURIComponent(image.url.split(/[?#]/)[0])));
          const rel = relative(base, target);
          if (isAbsolute(rel) || rel === '..' || rel.startsWith('../')) throw new Error('图片路径超出资料目录');
          if ((await stat(target)).size > 10 * 1024 * 1024) throw new Error('图片超过10MB限制');
          sha256 = createHash('sha256').update(await readFile(target)).digest('hex');
          identity = sha256; localPath = target;
        } catch (error) { identity = `${source}:${image.url}`; unavailableReason = error.message; }
      }
      let item = byIdentity.get(identity);
      if (!item) {
        item = { id: `IMG-${images.length + 1}`, url: image.url, localPath, sha256, ...(unavailableReason ? { unavailableReason } : {}), occurrences: [] };
        byIdentity.set(identity, item); images.push(item);
      }
      item.occurrences.push({ source, line: image.line, alt: image.alt, groupId: group.id });
      if (!group.imageIds.includes(item.id)) group.imageIds.push(item.id);
    }
  }
  return { version: '1.0', mode: 'chapter-context', occurrences, uniqueImages: images.length, images, groups };
}
