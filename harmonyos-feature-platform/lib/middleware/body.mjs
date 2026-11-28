import express from 'express';
import { reject, jsonBody } from '../http.mjs';
import {MAX_DOCUMENT_BYTES, DOCUMENT_SIZE_LABEL} from '../../engine/scripts/lib/document-limits.mjs';
const parser = express.json({ limit: '1mb', strict: false });
export const jsonRequest = [
  (req, res, next) => {
    if (!req.is('application/json')) reject('需要 application/json 请求', 415);
    next();
  },
  parser,
  (req, res, next) => {
    jsonBody(req);
    next();
  },
];
export function optionalJSON(req, res, next) {
  if (!(Number(req.headers['content-length'] || 0) > 0 || req.headers['transfer-encoding'])) {
    req.body = {};
    return next();
  }
  if (!req.is('application/json')) reject('需要 application/json 请求', 415);
  parser(req, res, (error) => {
    if (error) return next(error);
    try {
      jsonBody(req);
      next();
    } catch (failure) {
      next(failure);
    }
  });
}
const documentParser = express.raw({ type: () => true, limit: MAX_DOCUMENT_BYTES });
export const documentBody = (req, res, next) => documentParser(req, res, error => {
  if (error?.type === 'entity.too.large') return next(Object.assign(new Error('单个审查文档不能超过 ' + DOCUMENT_SIZE_LABEL), {status:413}));
  next(error);
});
