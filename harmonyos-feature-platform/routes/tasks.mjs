import { Router } from 'express';
import { optional, reject } from '../lib/http.mjs';
import { jsonRequest, optionalJSON } from '../lib/middleware/body.mjs';
export function tasksRouter({ tasks, executor, preparation }) {
  const router = Router({ caseSensitive: true, strict: true });
  router.get('/', (req, res) => res.json(tasks.list(req.query)));
  router.post('/', ...jsonRequest, async (req, res) => res.status(201).json(await tasks.create(req.body)));
  // Batch paths must be registered before the task ID routes.
  router.post('/batch-cancel', ...jsonRequest, async (req, res) => res.json(await tasks.batch('cancel', req.body.ids)));
  router.post('/batch-delete', ...jsonRequest, async (req, res) => res.json(await tasks.batch('delete', req.body.ids)));
  router.param('id', (req, res, next, id) => {
    tasks.find(id);
    next();
  });
  router.get('/:id', (req, res) => res.json(tasks.find(req.params.id)));
  router.get('/:id/verification-preparation', (req, res) => res.json(preparation.read(req.params.id)));
  router.post('/:id/verification-preparation/inspect', ...jsonRequest, async (req, res) => res.json(await preparation.inspect(req.params.id, req.body.kind)));
  router.put('/:id/verification-preparation', ...jsonRequest, async (req, res) => res.json(await preparation.save(req.params.id, req.body)));
  router.post('/:id/verification-preparation/signing-workspace', ...jsonRequest, async (req, res) => res.json(await preparation.createSigningWorkspace(req.params.id)));
  router.delete('/:id/verification-preparation/signing-workspace', async (req, res) => res.json(await preparation.abandonSigning(req.params.id)));
  router.delete('/:id', async (req, res) => res.json(await executor.remove(req.params.id)));
  router.get('/:id/preflight', async (req, res) => res.json(await executor.preflight(req.params.id)));
  router.get('/:id/log', async (req, res) =>
    res.json(
      await executor.logStore.read(req.params.id, {
        cursor: Number(req.query.cursor || 0),
        limit: Number(req.query.limit || 200),
        stageId: req.query.stage || undefined,
      }),
    ),
  );
  router.get('/:id/artifacts', (req, res) => res.json({ artifacts: tasks.find(req.params.id).artifacts }));
  router.get('/:id/artifacts/:artifactId/image', async (req, res) => {
    const image = await tasks.reportImage(req.params.id, req.params.artifactId, req.query.path);
    res.set({ 'Content-Type': image.type, 'Content-Disposition': 'inline', 'Content-Security-Policy': "default-src 'none'" });
    res.send(image.content);
  });
  router.get('/:id/artifacts/:artifactId', async (req, res) => {
    const artifact = await tasks.artifact(req.params.id, req.params.artifactId);
    res.set({
      'Content-Type':
        artifact.format === 'zip'
          ? 'application/zip'
          : artifact.format === 'json'
            ? 'application/json; charset=utf-8'
            : 'text/plain; charset=utf-8',
      'Content-Disposition': Object.hasOwn(req.query, 'preview')
        ? 'inline'
        : `attachment; filename*=UTF-8''${encodeURIComponent(artifact.downloadName)}`,
    });
    res.send(artifact.content);
  });
  router.post('/:id/probe-model', async (req, res) => res.json(await executor.probe(req.params.id)));
  router.post('/:id/pause', async (req, res) => res.json(await executor.pause(req.params.id)));
  router.post('/:id/cancel', async (req, res) => res.json(await executor.cancel(req.params.id)));
  router.post('/:id/run', optionalJSON, async (req, res) => {
    const input = req.body;
    if (input.restart !== undefined && typeof input.restart !== 'boolean') reject('restart 必须为布尔值');
    if (Object.hasOwn(input, 'upgradeVerification')) reject('已移除验证引擎升级功能，请使用普通恢复或重新执行');
    const reply = optional(input.reply, '补充回答', 6000);
    res.status(202).json(await tasks.run(req.params.id, reply, { restart: input.restart === true }));
  });
  return router;
}
