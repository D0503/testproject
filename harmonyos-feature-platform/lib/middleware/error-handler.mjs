export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  let status = error.status || 500;
  let message = error.message;
  if (error.type === 'entity.too.large') {
    status = 413;
    message = '请求内容过大';
  } else if (error.type === 'entity.parse.failed') {
    status = 400;
    message = 'JSON 格式无效';
  } else if (error instanceof URIError) {
    status = 400;
    message = '请求路径编码无效';
  } else if (error.type === 'charset.unsupported' || error.type === 'encoding.unsupported') {
    status = 415;
    message = '请求编码不支持';
  } else if (!error.status) {
    console.error('服务错误:', error);
    message = '本地服务处理失败，请检查服务日志。';
  }
  res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.status(status).json({ error: message });
}
