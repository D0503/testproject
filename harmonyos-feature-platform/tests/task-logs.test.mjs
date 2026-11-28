import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, appendFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createTaskLogs } from '../lib/task-logs.mjs';
import { createStore } from '../lib/store.mjs';
import { createExecutor } from '../lib/executor.mjs';

test('大量独立日志可按字节游标分页，中文和阶段筛选不丢失', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'task-logs-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const logs = await createTaskLogs(root);
  await Promise.all(
    Array.from({ length: 1100 }, (_, i) =>
      logs.append('HE-test', '中文日志' + i, { stageId: i % 2 ? 'prepare' : 'quality' }),
    ),
  );
  let cursor = 0,
    seen = [];
  do {
    const page = await logs.read('HE-test', { cursor, limit: 137 });
    seen.push(...page.logs);
    cursor = page.cursor;
    if (!page.hasMore) break;
  } while (true);
  assert.equal(seen.length, 1100);
  assert.equal(new Set(seen.map((l) => l.id)).size, 1100);
  assert.equal(seen[1099].message, '中文日志1099');
  const filtered = await logs.read('HE-test', { stageId: 'quality', limit: 500 });
  assert.ok(filtered.logs.every((l) => l.stageId === 'quality'));
});
test('旧日志迁移不丢失、不重复，状态文件不再保存日志数组', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'log-migrate-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = await createStore(root);
  await store.update((s) =>
    s.tasks.push({
      id: 'HE-legacy',
      mode: 'review',
      status: 'done',
      logs: [{ time: new Date().toISOString(), message: '原始记录' }],
    }),
  );
  const first = await createExecutor({ store, engineRoot: root, dataRoot: root });
  assert.equal(store.read().tasks[0].logs, undefined);
  await first.shutdown();
  const second = await createExecutor({ store, engineRoot: root, dataRoot: root });
  assert.equal((await second.logStore.read('HE-legacy')).logs.length, 1);
  await second.shutdown();
  assert.ok(!(await readFile(path.join(root, 'state.json'), 'utf8')).includes('原始记录'));
});

test('读取或首次追加前备份并清理未写完的尾行，保留完整日志且恢复后可继续追加', async t => {
  const root=await mkdtemp(path.join(os.tmpdir(),'log-tail-recovery-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  for(const firstOperation of ['read','append']) {
    const id='HE-'+firstOperation, file=path.join(root,'logs',id+'.ndjson');
    const old=await createTaskLogs(root);await old.append(id,'原始日志');
    const first=await old.read(id);
    await appendFile(file,'{"message":"写入中断');
    const damaged=await readFile(file);
    const reopened=await createTaskLogs(root);
    if(firstOperation==='read') await reopened.read(id,{cursor:first.cursor});
    await reopened.append(id,'恢复后的日志');
    const page=await reopened.read(id,{cursor:first.cursor});
    assert.ok(page.logs.some(log=>log.message==='恢复后的日志'));
    assert.equal(page.logs.filter(log=>log.message.includes('原文件已备份')).length,1);
    const backups=(await readdir(path.dirname(file))).filter(name=>name.startsWith(id+'.ndjson.recovery-'));
    assert.equal(backups.length,1);
    assert.deepEqual(await readFile(path.join(path.dirname(file),backups[0])),damaged);
    const all=await reopened.read(id);
    assert.equal(all.logs.filter(log=>log.message==='原始日志').length,1);
    assert.equal(page.hasMore,false);
    assert.ok(page.cursor>first.cursor);
    await reopened.remove(id);
    assert.ok(!(await readdir(path.dirname(file))).some(name=>name.startsWith(id+'.ndjson')));
  }
});

test('损坏的完整行与超长行显示错误提示并推进游标，后续有效日志仍可读取', async t => {
  const root=await mkdtemp(path.join(os.tmpdir(),'log-corrupt-line-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const logs=await createTaskLogs(root), file=path.join(root,'logs','HE-corrupt.ndjson');
  const record=message=>JSON.stringify({message,time:new Date().toISOString(),stageId:'quality'});
  await writeFile(file,[record('第一条'),'{bad}', 'x'.repeat(600*1024),record('最后一条')].join('\n')+'\n');
  let cursor=0,entries=[];
  for(let i=0;i<10;i++) {
    const page=await logs.read('HE-corrupt',{cursor,limit:1,stageId:'quality'});
    entries.push(...page.logs);
    assert.ok(page.cursor>cursor);cursor=page.cursor;
    if(!page.hasMore) break;
  }
  assert.deepEqual(entries.filter(log=>log.level!=='error').map(log=>log.message),['第一条','最后一条']);
  assert.equal(entries.filter(log=>log.level==='error').length,2);
  assert.ok((await readFile(file,'utf8')).includes('{bad}'));
});

test('分页缓冲区截断普通中文日志时保留该行，下一页完整读取而不误报损坏', async t => {
  const root=await mkdtemp(path.join(os.tmpdir(),'log-page-boundary-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const logs=await createTaskLogs(root);
  for(let i=0;i<25;i++) await logs.append('HE-page',i+':'+ '中'.repeat(10000));
  let cursor=0,entries=[];
  for(;;) {
    const page=await logs.read('HE-page',{cursor,limit:500});
    entries.push(...page.logs);cursor=page.cursor;
    if(!page.hasMore)break;
  }
  assert.equal(entries.length,25);
  assert.ok(entries.every(log=>log.level==='info'&&log.message.endsWith('中'.repeat(10000))));
});
