import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import path from 'node:path';
import { executionError, classified } from './errors.mjs';

function outputReason(output) {
  try {
    const result = JSON.parse(output);
    if (Array.isArray(result.failures) && result.failures.length)
      return result.failures.map((item) => `${item.snapshotId || item.officialUrl || '失败项'}：${item.detail || item.message || '未提供原因'}`).join('\n');
    if (typeof result.error === 'string') return result.error;
    if (typeof result.message === 'string') return result.message;
  } catch {}
  return output.trim();
}
export function createProcessRunner({ logs, spawnProcess = spawn, timeoutMs, idleTimeoutMs = 30 * 60 * 1000, heartbeatMs = 60000, onActivity = () => {}, isStopping, saveSession, parseEvent }) {
  function terminate(state) {
    for (const childState of state.children || []) terminate(childState);
    const child = state.child;
    if (!child?.pid) return;
    try {
      if (process.platform === 'win32')
        spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on(
          'error',
          () => child.kill(),
        );
      else process.kill(-child.pid, 'SIGTERM');
    } catch {}
    clearTimeout(state.killTimer);
    state.killTimer = setTimeout(() => {
      try {
        if (process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {}
    }, 3000);
    state.killTimer.unref();
  }
  async function program(command, state, { id, stageId, runId, cli = false }) {
    if (state.cancelled || isStopping()) throw new Error('任务停止');
    const child = spawnProcess(command.executable, command.args, {
      cwd: command.cwd,
      env: command.env || process.env,
      shell: false,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    state.child = child;
    let writes = Promise.resolve(),
      fatal = false,
      persistenceFailure = false,
      lastActivityAt = Date.now(),
      idleTimedOut = false;
    let stdoutTail = '', stderrTail = '';
    onActivity(id, { lastActivityAt, stageId, runId });
    const record = (message, level = 'info') => {
      writes = writes
        .then(() => logs.append(id, message, { stageId, runId, level }))
        .catch(() => {
          persistenceFailure = true;
          terminate(state);
        });
    };
    for (const [stream, isError] of [
      [child.stdout, false],
      [child.stderr, true],
    ]) {
      const decoder = new StringDecoder('utf8');
      let pending = '';
      // OpenCode read-image events contain base64 attachments (up to 10MB per image).
      // Parse the complete protocol event; only its summary is persisted by parseEvent.
      const lineLimit = cli && !isError ? 32 * 1024 * 1024 : 200000;
      const consume = (text) => {
        if (text.trim()) {
          lastActivityAt = Date.now();
          onActivity(id, { lastActivityAt, stageId, runId });
        }
        pending += text;
        let index;
        while ((index = pending.indexOf('\n')) >= 0) {
          const line = pending.slice(0, index);
          pending = pending.slice(index + 1);
          if (!line.trim()) continue;
          if (line.length > lineLimit) {
            fatal = '单条进程输出过长，执行停止。';
            record(fatal, 'error');
            terminate(state);
            pending = '';
            return;
          }
          if (isError) {
            stderrTail = (stderrTail + line + '\n').slice(-16000);
            record('[stderr] ' + line, 'error');
            continue;
          }
          const event = cli ? parseEvent(line) : { message: line };
          // Keep only decoded text, never raw CLI protocol/image attachments.
          if (event.message) stdoutTail = (stdoutTail + event.message + '\n').slice(-16000);
          if (event.error && !event.toolError) {
            fatal = event.message;
            terminate(state);
          }
          if (event.message) record(event.message, event.error ? 'error' : 'info');
          if (event.sessionId && event.sessionId !== state.sessionId) {
            state.sessionId = event.sessionId;
            writes = writes
              .then(() => saveSession(id, stageId, event.sessionId))
              .catch(() => {
                persistenceFailure = true;
                terminate(state);
              });
          }
        }
        if (pending.length > lineLimit) {
          fatal = '单条进程输出过长，执行停止。';
          record('单条进程输出过长，执行停止。', 'error');
          terminate(state);
          pending = '';
        }
      };
      stream.on('data', (chunk) => consume(decoder.write(chunk)));
      stream.on('end', () => consume(decoder.end() + '\n'));
    }
    const heartbeat = setInterval(() => {
      if (idleTimedOut) return;
      const idleMs = Date.now() - lastActivityAt;
      onActivity(id, { lastActivityAt, idleMs, stageId, runId });
      if (cli && idleTimeoutMs > 0 && idleMs >= idleTimeoutMs) {
        idleTimedOut = true;
        terminate(state);
      } else if (idleMs >= heartbeatMs) record(`等待执行器输出，已静默 ${Math.floor(idleMs / 1000)} 秒。`);
    }, Math.max(10, Math.min(heartbeatMs, idleTimeoutMs || heartbeatMs)));
    heartbeat.unref();
    let timedOut = false;
    const timer = timeoutMs > 0 ? setTimeout(() => {
      timedOut = true;
      terminate(state);
    }, timeoutMs) : null;
    timer?.unref();
    try {
      const exit = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code, signal) => resolve({ code, signal }));
      });
      await writes;
      if (state.cancelled || isStopping()) throw new Error('任务停止');
      if (persistenceFailure) throw new Error('日志写入失败');
      if (fatal) throw executionError(fatal, /输出截断|输出过长/.test(fatal) ? 'output_limit' : classified(new Error(fatal)).code);
      if (idleTimedOut) throw executionError(`连续 ${Math.round(idleTimeoutMs / 60000)} 分钟无执行器输出，已停止；可手动恢复审查任务。`, 'idle_timeout');
      if (timedOut) throw executionError('阶段执行超时', 'timeout');
      if (exit.code !== 0) {
        const reason = outputReason(stderrTail) || outputReason(stdoutTail);
        const script = command.args.find((arg) => /\.mjs$/.test(arg));
        const name = path.basename(script || command.executable);
        const status = exit.signal ? `被信号 ${exit.signal} 终止` : `退出码 ${exit.code}`;
        const detail = reason.length > 6000 ? reason.slice(0, 2900) + '\n…（输出已省略，完整内容见阶段日志）…\n' + reason.slice(-2900) : reason;
        const message = `${name} 执行失败（${status}）\n${detail || '进程未输出错误详情。'}`;
        const category = classified(new Error(reason || '')).code;
        throw executionError(message, stageId === 'freeze' && reason ? 'source_fetch' : category === 'unknown' ? 'process' : category);
      }
    } finally {
      clearTimeout(timer);
      clearInterval(heartbeat);
      if ((state.cancelled || timedOut || idleTimedOut || fatal) && process.platform !== 'win32') {
        const deadline = Date.now() + 3100;
        while (Date.now() < deadline) {
          try {
            process.kill(-child.pid, 0);
          } catch {
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 40));
        }
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {}
      }
      clearTimeout(state.killTimer);
      state.child = null;
    }
  }
  return { program, terminate };
}
