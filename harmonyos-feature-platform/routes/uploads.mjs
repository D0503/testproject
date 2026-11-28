import { Router } from 'express';
import { documentBody } from '../lib/middleware/body.mjs';
export function uploadsRouter({ uploads }) {
  const router = Router({ caseSensitive: true, strict: true });
  router.post('/', documentBody, async (req, res) =>
    res.status(201).json(await uploads.save(req.headers['x-file-name'], req.body)),
  );
  router.get('/:id', async (req, res) => {
    const upload = await uploads.read(req.params.id);
    res.set({
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(upload.name)}`,
    });
    res.send(upload.content);
  });
  return router;
}
