import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOpenCodeEvent } from '../lib/backends/opencode.mjs';

test('工具调用回合结束无用户日志，保留会话元数据且不设置流水线阶段', () => {
  const event = parseOpenCodeEvent(
    JSON.stringify({ type: 'step_finish', sessionID: 'session', part: { reason: 'tool-calls' } }),
  );
  assert.equal(event.message, '');
  assert.equal(event.sessionId, 'session');
  assert.equal(event.stage, undefined);
});
test('保留工具执行、进度说明、工具错误和最终输出', () => {
  assert.match(
    parseOpenCodeEvent(JSON.stringify({ type: 'tool_use', part: { tool: 'read', state: { status: 'completed' } } }))
      .message,
    /read：completed/,
  );
  assert.equal(
    parseOpenCodeEvent(JSON.stringify({ type: 'text', part: { text: '资料准备已完成' } })).message,
    '资料准备已完成',
  );
  assert.equal(
    parseOpenCodeEvent(JSON.stringify({ type: 'error', error: { message: 'provider failed' } })).error,
    true,
  );
  assert.match(
    parseOpenCodeEvent(
      JSON.stringify({ type: 'tool_use', part: { tool: 'bash', state: { status: 'error', error: 'build failed' } } }),
    ).message,
    /build failed/,
  );
  assert.match(
    parseOpenCodeEvent(JSON.stringify({ type: 'step_finish', part: { reason: 'stop' } })).message,
    /模型输出结束：stop/,
  );
});

test('输出上限与畸形工具调用明确标记为致命错误，普通工具失败可恢复', () => {
  assert.equal(parseOpenCodeEvent(JSON.stringify({ type: 'step_finish', part: { reason: 'length' } })).error, true);
  const invalid = parseOpenCodeEvent(JSON.stringify({ type: 'tool_use', part: { tool: 'write', state: { status: 'error', error: "Model tried to call unavailable tool 'invalid'" } } }));
  assert.equal(invalid.error, true);
  assert.equal(invalid.toolError, false);
});
