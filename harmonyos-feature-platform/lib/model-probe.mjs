import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);
const cache = new Map();
export async function availableModels(executable, { refresh = false } = {}) {
  const cached = cache.get(executable);
  if (!refresh && cached && Date.now() - cached.at < 60000) return cached.promise;
  const promise = run(executable, ['models'], { timeout: 10000, maxBuffer: 1024 * 1024, env: process.env })
    .then(({ stdout }) => new Set(stdout.split(/\r?\n/).map(s => s.trim()).filter(s => /^[\w.-]+\/\S+$/.test(s))));
  cache.set(executable, { at: Date.now(), promise });
  try { return await promise; } catch (error) { cache.delete(executable); throw error; }
}
export async function probeModel(executable, model) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'harmony-model-probe-'));
  try {
  const { stdout } = await run(executable, ['run', '仅回复 CONNECTION_OK，不调用工具，不读取或修改文件。', '--model', model, '--format', 'json', '--dir', directory], {
    timeout: 60000, maxBuffer: 1024 * 1024,
    env: { ...process.env, OPENCODE_CONFIG_CONTENT: JSON.stringify({ snapshot: false, permission: { '*': 'deny' } }) },
  });
  const events = stdout.split(/\r?\n/).filter(Boolean).map(line => { try { return JSON.parse(line); } catch { return {}; } });
  const error = events.find(e => e.type === 'error');
  if (error) throw new Error(error.error?.data?.message || error.error?.message || '模型连通性检查失败');
  if (!events.some(e => e.type === 'text' && e.part?.text?.includes('CONNECTION_OK'))) throw new Error('未收到模型连通性确认');
  return { ok: true, model, checkedAt: new Date().toISOString() };
  } finally { await rm(directory, { recursive: true, force: true }); }
}
