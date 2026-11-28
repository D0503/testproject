import http from 'node:http';
import express from 'express';
import { loadCapabilities } from './capabilities.mjs';
import { createStore } from './store.mjs';
import { createExecutor } from './executor.mjs';
import { reject } from './http.mjs';
import { createTaskInput } from './task-input.mjs';
import { localAccess } from './middleware/local-access.mjs';
import { staticFiles } from './middleware/static-files.mjs';
import { errorHandler } from './middleware/error-handler.mjs';
import { createTasksService } from './services/tasks-service.mjs';
import { createSettingsService } from './services/settings-service.mjs';
import { createUploadsService } from './services/uploads-service.mjs';
import { systemRouter } from '../routes/system.mjs';
import { capabilitiesRouter } from '../routes/capabilities.mjs';
import { settingsRouter } from '../routes/settings.mjs';
import { uploadsRouter } from '../routes/uploads.mjs';
import { tasksRouter } from '../routes/tasks.mjs';
import { createModelCatalog } from './model-catalog.mjs';
import { createCapabilityOnboarding } from './capability-onboarding.mjs';
import { createVerificationPreparation } from './verification-preparation.mjs';

export async function createExpressApp({ staticRoot, engineRoot, dataRoot, executorOptions = {}, modelCatalogOptions = {}, onboardingOptions = {} }) {
  const store = await createStore(dataRoot);
  let executor, onboarding;
  try {
    executor = await createExecutor({ store, engineRoot, dataRoot, ...executorOptions });
    const modelCatalog = createModelCatalog({ resolveExecutable: executorOptions.resolveExecutable, ...modelCatalogOptions });
    await modelCatalog.refresh({ force: false });
    onboarding = await createCapabilityOnboarding({ engineRoot, dataRoot, settings: () => store.read().settings,
      resolveExecutable: executorOptions.resolveExecutable, withExecutionSlot: executor.withExecutionSlot, ...onboardingOptions });
    const shutdownExecutor = executor.shutdown.bind(executor);
    let shutdown;
    executor.shutdown = () => shutdown ||= (async () => {
      await Promise.all([onboarding.shutdown(), shutdownExecutor()]);
      await store.close();
    })();
    const capabilities = async () => {
      try {
        return await loadCapabilities(engineRoot);
      } catch (error) {
        console.error('能力读取失败:', error.message);
        reject('能力注册表无法读取，请检查 engine 目录与场景文件', 503);
      }
    };
    const tasks = createTasksService({ store, executor, taskInput: createTaskInput({ capabilities, store }) });
    const app = express();
    app.disable('x-powered-by');
    app.disable('etag');
    app.set('trust proxy', false);
    app.set('case sensitive routing', true);
    app.set('strict routing', true);
    app.set('query parser', 'simple');
    app.locals.executor = executor;
    app.use(localAccess);
    app.use('/api', systemRouter({ executor, settings: () => store.read().settings, modelCatalog }));
    app.use('/api/capabilities', capabilitiesRouter({ capabilities, dataRoot, engineRoot, onboarding, store }));
    app.use('/api/settings', settingsRouter({ settings: createSettingsService(store, executor) }));
    app.use('/api/uploads', uploadsRouter({ uploads: createUploadsService({ store, dataRoot }) }));
    app.use('/api/tasks', tasksRouter({ tasks, executor, preparation: createVerificationPreparation({store, dataRoot, onReleased: () => executor.reschedule()}) }));
    app.use('/api', (req, res) => res.status(404).json({ error: '接口或请求方法不支持' }));
    app.use(await staticFiles(staticRoot));
    app.use((req, res) => res.status(404).json({ error: '页面不存在' }));
    app.use(errorHandler);
    return app;
  } catch (error) {
    await onboarding?.shutdown();
    if (executor) await executor.shutdown();
    await store.close();
    throw error;
  }
}

// Keep the existing server lifecycle contract for callers and shutdown handling.
export async function createApp(options) {
  const app = await createExpressApp(options);
  const server = http.createServer(app);
  server.executor = app.locals.executor;
  server.app = app;
  return server;
}
