import { resolveOpenCodeExecutable, buildOpenCodeCommand, parseOpenCodeEvent } from './opencode.mjs';
export function getBackend(name) {
  if (name !== 'OpenCode') throw new Error('不支持的 AI 后端：' + name);
  return {
    resolveExecutable: resolveOpenCodeExecutable,
    buildCommand: buildOpenCodeCommand,
    parseEvent: parseOpenCodeEvent,
  };
}
