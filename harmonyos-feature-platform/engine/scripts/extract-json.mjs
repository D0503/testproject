#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
// Extract bounded JSON fields without sending giant single-line records to grep.
const [file, field = '', offsetArg = '0', limitArg = '8000'] = process.argv.slice(2);
const offset = Number(offsetArg), limit = Number(limitArg);
if (!file || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 16000)
  throw new Error('用法：node extract-json.mjs 文件 字段路径 [字符偏移] [长度，最多16000]');
let value = JSON.parse(await readFile(file, 'utf8'));
for (const key of field.split('.').filter(Boolean)) {
  if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) throw new Error('字段不存在：' + field);
  value = value[key];
}
const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
console.log(JSON.stringify({ field, offset, total: text.length, hasMore: offset + limit < text.length, text: text.slice(offset, offset + limit) }));
