import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './lib/server.mjs';
import { resolveRuntimePaths } from './lib/runtime-paths.mjs';
const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 必须是 1 至 65535 的整数');
const server = await createApp(resolveRuntimePaths(root));
server.on('error', async (error) => {
  console.error(error.code === 'EADDRINUSE' ? `端口 ${port} 已被占用，请设置其他 PORT。` : error.message);
  process.exitCode = 1;
  await server.executor.shutdown();
});
server.listen(port, '127.0.0.1', () =>
  console.log(`Local: http://127.0.0.1:${port}\n本地任务服务已就绪；OpenCode CLI 执行器已接入。`),
);
let closing = false;
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    await server.executor.shutdown();
    server.closeAllConnections();
    server.close(() => process.exit(0));
  });
