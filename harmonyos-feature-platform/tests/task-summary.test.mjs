import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTasksService } from '../lib/services/tasks-service.mjs';
test('摘要分页省略大上下文，详情和导出仍保留完整数据', () => {
  const state = { tasks: Array.from({length:3}, (_,i)=>({id:'HE-'+i,context:{large:'data'},executions:[{}],preflight:{},userReplies:['reply'],stages:[],artifacts:[]})) };
  const service = createTasksService({store:{read:(select=s=>s)=>structuredClone(select(state))},executor:{activity:()=>({lastActivityAt:123})}});
  const page = service.list({summary:'1',offset:1,limit:1});
  assert.equal(page.tasks[0].id,'HE-1');
  assert.equal(page.tasks[0].context,undefined);
  assert.equal(page.tasks[0].activity.lastActivityAt,123);
  assert.equal(page.hasMore,true);
  assert.deepEqual(service.find('HE-1').context,{large:'data'});
  assert.deepEqual(service.list().tasks[0].executions,[{}]);
  assert.throws(()=>service.list({summary:'1',offset:-1}));
});
