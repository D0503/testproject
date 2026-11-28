import {basename, delimiter, dirname, isAbsolute, join, resolve} from 'node:path';

export const BUILD_ENVIRONMENT_KEY = 'HARMONY_BUILD_ENVIRONMENT';
const selectors = ['DEVECO_CLI_STUDIO_PATH', 'DEVECO_CLI_CLT_PATH', 'DEVECO_HOME', 'DEVECO_PATH'];
export const sdkRoot = sdk => basename(resolve(sdk)) === 'default' ? dirname(resolve(sdk)) : resolve(sdk);

// Only persist tool paths and environment selectors, never the inherited process
// environment (which may contain model credentials and signing passwords).
export function buildEnvironmentBinding(tools) {
  return {
    schemaVersion:1, sdk:tools.env.DEVECO_SDK_HOME, javaHome:tools.env.JAVA_HOME,
    studio:tools.env.DEVECO_CLI_STUDIO_PATH || '', clt:tools.env.DEVECO_CLI_CLT_PATH || '',
    tools:{node:tools.node, ohpm:tools.ohpm, hvigor:tools.hvigor},
  };
}

export function applyBuildEnvironment(binding, inherited = process.env) {
  if (binding?.schemaVersion !== 1 ||
      ![binding.sdk, binding.javaHome, binding.tools?.node, binding.tools?.ohpm, binding.tools?.hvigor].every(value => typeof value === 'string' && isAbsolute(value)) ||
      ![binding.studio, binding.clt].every(value => typeof value === 'string' && (!value || isAbsolute(value))))
    throw new Error('本轮构建环境绑定无效，请重新保存验证设置');
  const env = {...inherited};
  for (const key of selectors) delete env[key];
  if (binding.studio) env.DEVECO_CLI_STUDIO_PATH = binding.studio;
  if (binding.clt) env.DEVECO_CLI_CLT_PATH = binding.clt;
  env.DEVECO_SDK_HOME = binding.sdk;
  env.JAVA_HOME = binding.javaHome;
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'PATH';
  const javaBin = join(binding.javaHome, 'bin');
  env[pathKey] = [javaBin, ...(env[pathKey] || '').split(delimiter).filter(part => part && part !== javaBin)].join(delimiter);
  env[BUILD_ENVIRONMENT_KEY] = JSON.stringify(binding);
  return env;
}

export function boundBuildTools(env, sdk) {
  if (!env[BUILD_ENVIRONMENT_KEY]) return null;
  const binding = JSON.parse(env[BUILD_ENVIRONMENT_KEY]);
  const effective = applyBuildEnvironment(binding, env);
  if (sdk && sdkRoot(sdk) !== sdkRoot(binding.sdk))
    throw new Error('SDK 与本轮已检查的构建环境不一致，请在验证设置中确认切换');
  return {...binding.tools, env:effective};
}
