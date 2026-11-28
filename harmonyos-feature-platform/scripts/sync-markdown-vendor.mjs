import { mkdir, copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = new URL('../', import.meta.url);
const destination = new URL('dist/vendor/', root);
await mkdir(destination, { recursive: true });
for (const [source, name] of [
  ['node_modules/markdown-it/dist/browser/markdown-it.umd.min.js', 'markdown-it.min.js'],
  ['node_modules/dompurify/dist/purify.min.js', 'purify.min.js'],
  ['node_modules/markdown-it/LICENSE', 'markdown-it.LICENSE'],
  ['node_modules/dompurify/LICENSE', 'dompurify.LICENSE'],
]) await copyFile(fileURLToPath(new URL(source, root)), fileURLToPath(new URL(name, destination)));
