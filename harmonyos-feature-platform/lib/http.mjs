export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const reject = (message, status = 400) => {
  throw new ApiError(status, message);
};
export const absolute = (value) => typeof value === 'string' && /^(\/|[a-zA-Z]:[\\/])/.test(value);
export function text(value, label, max = 3000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) reject(`${label}必填且最多 ${max} 个字符`);
  return value.trim();
}
export function optional(value, label, max = 3000) {
  return value == null || value === '' ? '' : text(value, label, max);
}
export function jsonBody(req) {
  if (!req.body || Array.isArray(req.body) || typeof req.body !== 'object') reject('请求应为 JSON 对象');
  return req.body;
}
