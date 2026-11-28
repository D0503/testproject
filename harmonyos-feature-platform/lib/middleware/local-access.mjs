import { reject } from '../http.mjs';
export function localAccess(req, res, next) {
  const authority = req.headers.host || '';
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(authority)) reject('无效的本地服务地址', 403);
  if (req.headers.origin && req.headers.origin !== `http://${authority}`) reject('拒绝跨来源请求', 403);
  res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  try {
    decodeURIComponent(req.path);
  } catch {
    reject('请求路径编码无效', 400);
  }
  next();
}
