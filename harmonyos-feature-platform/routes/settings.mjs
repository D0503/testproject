import { Router } from 'express';
import { jsonRequest } from '../lib/middleware/body.mjs';
export function settingsRouter({ settings }) {
  const router = Router({ caseSensitive: true, strict: true });
  router.get('/', (req, res) => res.json(settings.read()));
  router.put('/', ...jsonRequest, async (req, res) => res.json(await settings.save(req.body)));
  return router;
}
