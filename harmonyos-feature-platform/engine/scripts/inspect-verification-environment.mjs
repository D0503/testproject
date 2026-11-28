#!/usr/bin/env node
import { resolveBuildTools, executeBuildStage } from './lib/hvigor-build.mjs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {buildEnvironmentBinding} from './lib/build-environment.mjs';

export async function inspectVerificationEnvironment({ sdk = process.env.DEVECO_SDK_HOME, env = process.env } = {}) {
  if (!sdk) return { ok: false, error: '未设置 SDK 路径' };
  try {
    const tools = await resolveBuildTools(sdk, env);
    const result = await executeBuildStage({ command: tools.node, args: ['-e',
      'console.log(JSON.stringify({studio:process.env.DEVECO_CLI_STUDIO_PATH||null,sdk:process.env.DEVECO_SDK_HOME,node:process.execPath,javaHome:process.env.JAVA_HOME}))'] }, process.cwd(), tools.env, 10000);
    if (result.exitCode !== 0) throw new Error('构建 Node 子进程环境检查失败');
    const effective = JSON.parse(result.stdout.trim());
    const java = await executeBuildStage({command: resolve(tools.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java'), args: ['-version']}, process.cwd(), tools.env, 10000);
    if (java.exitCode !== 0) throw new Error('构建 JDK 无法启动');
    return { ok: true, checkedAt: new Date().toISOString(), effective, tools: {node: tools.node, ohpm: tools.ohpm, hvigor: tools.hvigor}, binding:buildEnvironmentBinding(tools), buildVerified: false };
  } catch (error) { return { ok: false, error: error.message, buildVerified: false }; }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const result = await inspectVerificationEnvironment();
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 2;
}
