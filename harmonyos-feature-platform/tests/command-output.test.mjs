import test from 'node:test';
import assert from 'node:assert/strict';
import {createCommandOutput, formatCommandEvidence} from '../engine/scripts/lib/command-output.mjs';

test('启动警告先于安装输出，证据保留接收顺序及原始双流', () => {
  const output = createCommandOutput();
  const warning = 'Ensure the project source is trusted before proceeding.\n';
  output.record('stderr', warning);
  output.record('stdout', 'Installing artifacts');
  output.record('stderr', 'diagnostic\n');
  output.record('stdout', ' to device...\n');
  const result = {...output.snapshot(), command: 'devecocli run', exitCode: 0};
  assert.equal(result.stdout, 'Installing artifacts to device...\n');
  assert.equal(result.stderr, warning + 'diagnostic\n');
  assert.deepEqual(result.outputEvents.map(event => event.stream), ['stderr', 'stdout', 'stderr', 'stdout']);
  result.outputEvents.forEach((event, index) => {
    assert.equal(event.sequence, index + 1);
    assert.ok(Number.isFinite(Date.parse(event.receivedAt)));
  });
  const log = formatCommandEvidence(result);
  assert.ok(log.indexOf(warning) < log.indexOf('Installing artifacts'));
  assert.ok(log.indexOf('Installing artifacts') < log.indexOf('diagnostic'));
  assert.ok(log.indexOf('diagnostic') < log.indexOf(' to device...'));
  assert.equal(result.exitCode, 0);
});

test('旧结果明确标记无时序，空流和进程异常仍可呈现', () => {
  const log = formatCommandEvidence({command: 'legacy', stdout: 'out', stderr: 'err'});
  assert.match(log, /chronological order unavailable/);
  assert.match(log, /\[stdout\]\nout/);
  assert.match(log, /\[stderr\]\nerr/);
  const output = createCommandOutput();
  output.record('process', 'spawn ENOENT');
  assert.match(formatCommandEvidence({command: 'missing', ...output.snapshot()}), /process\nspawn ENOENT/);
  assert.match(formatCommandEvidence({command: 'empty', ...createCommandOutput().snapshot()}), /\$ empty/);
});
