import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createProcessRunner } from '../lib/process-runner.mjs';
import { parseOpenCodeEvent } from '../lib/backends/opencode.mjs';

async function fail({ stdout = '', stderr = '', code = 3, signal = null, stageId = 'test', cli = false } = {}) {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  const runner = createProcessRunner({
    logs: { append: async () => {} }, isStopping: () => false,
    saveSession: async () => {}, parseEvent: parseOpenCodeEvent,
    spawnProcess: () => {
      setImmediate(() => {
        child.stdout.end(stdout); child.stderr.end(stderr);
        setImmediate(() => child.emit('close', code, signal));
      });
      return child;
    },
  });
  return runner.program({ executable: 'node', args: ['/engine/scripts/freeze-snapshot.mjs'], cwd: process.cwd() }, {}, { id: 'test', stageId, cli });
}

test('官网冻结失败直接展示结构化失败入口和原因（含无末尾换行）', async () => {
  await assert.rejects(fail({ stageId: 'freeze', stdout: JSON.stringify({ status: 'failed', failures: [
    { snapshotId: 'float-view-guide', detail: '正文或哈希无效' },
    { snapshotId: 'market-watch-practice', detail: '正文哈希缺失' },
  ] }, null, 2) }), error => {
    assert.equal(error.codeCategory, 'source_fetch');
    assert.match(error.message, /freeze-snapshot.mjs.*退出码 3/);
    assert.match(error.message, /float-view-guide：正文或哈希无效/);
    assert.match(error.message, /market-watch-practice：正文哈希缺失/);
    return true;
  });
});
test('stderr保留实际错误并识别认证错误，不被stdout覆盖', async () => {
  await assert.rejects(fail({ stderr: 'Unauthorized: invalid API key', stdout: 'progress', cli: true }), error => {
    assert.equal(error.codeCategory, 'authentication');
    assert.match(error.message, /Unauthorized/);
    assert.doesNotMatch(error.message, /progress/);
    return true;
  });
});
test('无stderr时使用stdout，输出受限', async () => {
  await assert.rejects(fail({ stdout: 'x'.repeat(20000) + '\nactual failure' }), error => {
    assert.match(error.message, /actual failure/);
    assert.ok(error.message.length < 6200);
    return true;
  });
});
test('没有输出时明确指出无详情，并正确显示终止信号', async () => {
  await assert.rejects(fail({ code: null, signal: 'SIGTERM' }), /被信号 SIGTERM 终止.*\n进程未输出错误详情/);
});
