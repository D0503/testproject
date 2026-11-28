import express from 'express';
import path from 'node:path';
import { realpath, stat } from 'node:fs/promises';
import { reject } from '../http.mjs';
export async function staticFiles(staticRoot) {
  const root = await realpath(staticRoot);
  const serve = express.static(root, {
    index: 'index.html',
    redirect: false,
    etag: false,
    lastModified: false,
    maxAge: 0,
    cacheControl: false,
    dotfiles: 'deny',
  });
  return async (req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method)) reject('不支持该请求方法', 405);
    const pathname = decodeURIComponent(req.path);
    const file = await realpath(path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))).catch(() =>
      reject('页面不存在', 404),
    );
    const relative = path.relative(root, file);
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
      reject('路径不可访问', 403);
    if (!(await stat(file)).isFile()) reject('页面不存在', 404);
    serve(req, res, next);
  };
}
