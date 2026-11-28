import { jsonRequest } from '../lib/middleware/body.mjs';
import { createSkillEditor } from '../lib/skill-editor.mjs';
import { Router } from 'express';
import { listEngineVersions } from '../lib/capability-versions.mjs';
export function capabilitiesRouter({ capabilities, dataRoot, engineRoot, onboarding, store }) {
  const router = Router({ caseSensitive: true, strict: true });
  const editor = createSkillEditor({ engineRoot, dataRoot });
  router.get('/onboarding', (req, res) => res.json({ jobs: onboarding.list() }));
  router.post('/onboarding', ...jsonRequest, async (req, res) => res.status(202).json(await onboarding.create(req.body)));
  router.get('/onboarding/:id', (req, res) => res.json(onboarding.get(req.params.id)));
  router.post('/onboarding/:id/retry', ...jsonRequest, async (req, res) => res.status(202).json(await onboarding.retry(req.params.id, req.body)));
  router.post('/onboarding/:id/cancel', ...jsonRequest, async (req, res) => res.json(await onboarding.cancel(req.params.id)));
  router.post('/onboarding/:id/abandon', ...jsonRequest, async (req, res) => res.json(await onboarding.abandon(req.params.id)));
  router.post('/onboarding/:id/delete', ...jsonRequest, async (req, res) => res.json(await onboarding.remove(req.params.id)));
  for (const action of ['discover', 'confirm', 'apply'])
    router.post('/onboarding/:id/' + action, ...jsonRequest, async (req, res) => res.status(202).json(await onboarding[action](req.params.id, req.body)));
  router.get('/skill', async (req, res) => res.json(await editor.state()));
  router.get('/skill/file', async (req, res) => res.json(await editor.read(req.query.path)));
  for (const action of ['create', 'write', 'restore', 'remove', 'move', 'review', 'discard', 'apply'])
    router.post('/skill/' + action, jsonRequest, async (req, res) => res.json(await editor[action](req.body)));
  router.get('/versions', (req, res) => res.json({ versions: listEngineVersions(store.read().tasks) }));
  router.get('/', async (req, res) => res.json(await capabilities()));
  return router;
}
