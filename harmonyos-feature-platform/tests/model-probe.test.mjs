import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, chmod, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { availableModels, probeModel } from '../lib/model-probe.mjs';

test('模型清单与真实连通性分别判断，不把密钥错误当作成功', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'model-probe-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const executable = path.join(root, 'cli');
  await writeFile(executable, `#!${process.execPath}
if(process.argv[2]==='models') console.log('provider/good\\nprovider/bad');
else if(process.argv.includes('provider/bad')) console.log(JSON.stringify({type:'error',error:{message:'invalid API key'}}));
else console.log(JSON.stringify({type:'text',part:{text:'CONNECTION_OK'}}));
`);
  await chmod(executable, 0o700);
  assert.equal((await availableModels(executable)).has('provider/good'), true);
  assert.equal((await availableModels(executable)).has('wrong/model'), false);
  assert.equal((await probeModel(executable, 'provider/good')).ok, true);
  await assert.rejects(probeModel(executable, 'provider/bad'), /invalid API key/);
});
