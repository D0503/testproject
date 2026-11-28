import { Router } from 'express';
import { platformMeta } from '../lib/meta.mjs';
import { jsonRequest } from '../lib/middleware/body.mjs';
export function systemRouter({ executor, settings = () => ({}), modelCatalog }) {
  const router = Router({ caseSensitive: true, strict: true });
  router.get('/health', async (req, res) => res.json({ status: 'ok', ...(await executor.health()) }));
  router.get('/preflight', async (req, res) => res.json(await executor.preflight()));
  router.get('/meta', (req, res) => res.json(platformMeta(settings(), modelCatalog?.read())));
  router.post('/models/refresh', ...jsonRequest, async (req, res) => {
    await modelCatalog.refresh();
    res.json(platformMeta(settings(), modelCatalog.read()).models);
  });
  return router;
}
