import {createHash} from 'node:crypto';

const hash = text => createHash('sha256').update(text, 'utf8').digest('hex');

export function validateSourceCapture(capture) {
  if (capture === undefined) return; // Historical captures remain usable.
  if (capture?.version !== '1.0' || !Array.isArray(capture.responses) || !capture.responses.length)
    throw new Error('原始响应记录无效');
  for (const response of capture.responses) {
    if (typeof response?.body !== 'string' || hash(response.body) !== response.sha256 ||
        typeof response.url !== 'string' || !Number.isFinite(Date.parse(response.capturedAt)))
      throw new Error('原始响应 SHA-256 或来源元数据不匹配');
  }
  if (capture.documentHtml !== undefined) {
    const html = capture.documentHtml;
    if (typeof html?.body !== 'string' || hash(html.body) !== html.sha256)
      throw new Error('原始 HTML SHA-256 不匹配');
    let payload;
    try { payload = JSON.parse(capture.responses.at(-1).body); } catch {}
    if (payload?.value?.content?.content !== html.body)
      throw new Error('原始 HTML 与接口响应不一致');
  }
}
