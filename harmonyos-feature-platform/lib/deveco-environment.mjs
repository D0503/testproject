import { existsSync } from 'node:fs';
import path from 'node:path';
import {applyBuildEnvironment, BUILD_ENVIRONMENT_KEY} from '../engine/scripts/lib/build-environment.mjs';

export const executionSettings = (task, settings) => ({...settings, ...task?.executionConfig});

// Explicit settings win; inference is limited to the configured SDK's enclosing app.
export function devecoEnvironment(settings = {}, inherited = process.env) {
  if (settings.buildEnvironment) return applyBuildEnvironment(settings.buildEnvironment, inherited);
  const env = { ...inherited };
  delete env[BUILD_ENVIRONMENT_KEY];
  if (settings.sdk) env.DEVECO_SDK_HOME = settings.sdk;
  if (settings.studio) env.DEVECO_CLI_STUDIO_PATH = settings.studio;
  if (!env.DEVECO_CLI_STUDIO_PATH && !env.DEVECO_CLI_CLT_PATH) {
    const match = (settings.sdk || env.DEVECO_SDK_HOME || '').match(/^(.*\.app)\/Contents\/sdk(?:\/|$)/);
    if (match && existsSync(path.join(match[1], 'Contents/tools/node/bin/node')))
      env.DEVECO_CLI_STUDIO_PATH = match[1];
  }
  return env;
}
