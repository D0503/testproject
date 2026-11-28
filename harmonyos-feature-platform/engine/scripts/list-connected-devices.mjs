#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access } from 'node:fs/promises';
import { delimiter, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const execute = promisify(execFile);

export async function resolveHdc(env = process.env) {
  const sdk = env.DEVECO_SDK_HOME;
  const exe = process.platform === 'win32' ? 'hdc.exe' : 'hdc';
  const candidates = [
    ...(sdk ? [join(sdk, 'default/openharmony/toolchains', exe), join(sdk, 'openharmony/toolchains', exe), join(sdk, 'toolchains', exe)] : []),
    ...(env.HARMONY_BUILD_ENVIRONMENT ? [] : (env.PATH || '').split(delimiter).filter(Boolean).map(dir => join(dir, exe))),
  ];
  for (const file of candidates) { try { await access(file); return file; } catch {} }
  throw new Error('未找到 HDC，请配置 SDK 路径或 PATH');
}

export async function listConnectedDevices({ env = process.env, commandRunner = execute } = {}) {
  const executable = await resolveHdc(env);
  const { stdout = '', stderr = '' } = await commandRunner(executable, ['list', 'targets'], {
    env, timeout: 10000, maxBuffer: 1024 * 1024, windowsHide: true,
  });
  if (/connect server failed|error|failed/i.test(stdout + stderr)) throw new Error('HDC 查询失败：' + (stdout + stderr).trim());
  const serials = [...new Set(stdout.split(/\r?\n/).map(s => s.trim()).filter(s => s && !/^\[Empty\]$/i.test(s)))];
  if (serials.some(s => !/^[\w.:-]+$/.test(s))) throw new Error('HDC 返回无法识别的设备清单');
  return { status: serials.length ? 'selection_required' : 'none_connected', executable,
    exitCode: 0, stdout, stderr, requiresUserSelection: serials.length > 0,
    candidates: serials.map(serial => ({ selectionId: serial, serial, name: serial, deviceType: 'connected-device' })) };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  listConnectedDevices().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
    console.error(JSON.stringify({ status: 'error', error: error.killed ? 'HDC 查询超时' : error.message }));
    process.exitCode = 2;
  });
}
