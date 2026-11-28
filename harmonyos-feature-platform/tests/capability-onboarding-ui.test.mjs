import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { openCapabilityOnboarding, onboardingProgress } from '../dist/capability-onboarding.js';

const url = 'https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/new-feature';
async function settleUntil(check) {
  for (let i = 0; i < 50; i++) { if (check()) return; await new Promise(resolve => setImmediate(resolve)); }
  assert.ok(check(), '弹窗操作未完成');
}

test('自动接入弹窗提交链接、选择模型、轮询进度，关闭不取消后台任务', async t => {
  const dom = new JSDOM('');
  const previous = Object.fromEntries(['window', 'document', 'fetch', 'setTimeout', 'clearTimeout'].map(key => [key, globalThis[key]]));
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  t.after(() => { Object.assign(globalThis, previous); dom.window.close(); });
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new dom.window.Event('close')); };
  let poll, applied = 0, submitted, job = null;
  const calls = [];
  globalThis.setTimeout = fn => { poll = fn; return 1; };
  globalThis.clearTimeout = () => { poll = null; };
  globalThis.fetch = async (endpoint, options) => {
    calls.push(endpoint);
    if(endpoint==='/api/capabilities') return {ok:true,json:async()=>({features:[{id:'existing',name:'已有能力'}]})};
    if (options.method === 'POST') {
      submitted = JSON.parse(options.body);
      job = { id: 'ON-test', urls: [url], status: 'running', stage: 'crawl', createdAt: new Date().toISOString(), pages: [], logs: [] };
      return { ok: true, json: async () => job };
    }
    return { ok: true, json: async () => endpoint.endsWith('onboarding') ? { jobs: job ? [job] : [] } : job };
  };
  await openCapabilityOnboarding({ models: { choices: [{ id: 'test/model', label: '测试模型' }], defaults: { development: 'test/model' } }, onApplied: async () => applied++ });
  const dialog = document.querySelector('dialog'), form = dialog.querySelector('form');
  assert.equal(dialog.querySelector('h2').textContent,'自动接入新特性');
  assert.equal(dialog.querySelector('[data-onboard-records]'),null);
  assert.equal(dialog.querySelector('[data-onboard-workspace]').hidden,true);
  assert.ok(!calls.includes('/api/capabilities/onboarding'));
  assert.equal(form.elements.featureName.required,true);
  assert.equal(form.elements.pageBudget.closest('details').open, false);
  assert.equal(form.elements.maxDepth.closest('details').open, false);
  assert.equal(form.elements.pageBudget.value, '60');
  assert.equal(form.elements.maxDepth.value, '3');
  form.elements.featureName.value = '卡片交互';
  form.elements.targetFeatureId.value = 'existing';
  form.elements.targetFeatureId.dispatchEvent(new dom.window.Event('change'));
  assert.equal(form.elements.featureName.value,'已有能力');
  assert.equal(form.elements.featureName.readOnly,true);
  assert.equal(form.elements.featureId.value,'existing');
  form.elements.targetFeatureId.value = '';
  form.elements.targetFeatureId.dispatchEvent(new dom.window.Event('change'));
  assert.equal(form.elements.featureName.value,'卡片交互');
  assert.equal(form.elements.featureName.readOnly,false);
  assert.equal(form.elements.featureName.required,true);
  form.elements.urls.value = url;
  form.elements.scope.value = '按钮效果';
  form.dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
  await settleUntil(() => poll);
  assert.deepEqual(submitted, { urls: [url], featureName:'卡片交互', targetFeatureId: '', limits: {pageBudget:60,maxDepth:3}, scope: '按钮效果', model: 'test/model' });
  assert.equal(dialog.querySelector('[data-onboard-cancel]').hidden, false);
  job = { ...job, status: 'done', stage: 'apply', featureId: 'new-feature', featureName: '新特性', scenarioCount: 2 };
  const refresh = poll; await refresh();
  assert.equal(applied, 1);
  assert.match(dialog.querySelector('[data-onboard-progress]').textContent, /已接入/);
  assert.equal(poll, null);
  dialog.querySelector('[data-onboard-close]').click();
  assert.equal(document.querySelector('dialog'), null);
  assert.ok(!calls.some(endpoint => endpoint.endsWith('/cancel')));
});

test('接入进度区转义模型内容并清晰区分契约校验与运行验证', () => {
  const html = onboardingProgress({ urls: [url], status: 'done', stage: 'apply', featureName: '<script>', featureId: 'new', summary: '<img onerror=evil()>', pages: [], logs: [] });
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img onerror'));
  assert.match(html, /设备效果仍需创建验证任务确认/);
});

test('损坏的接入记录展示错误与记录 ID，不依赖原始链接或阻断进度区渲染', () => {
  const html=onboardingProgress({id:'ON-damaged',urls:[],status:'unreadable',stage:'load',error:'原文件已保留，请修复后重启',pages:[],logs:[]});
  assert.match(html,/记录不可读取/);
  assert.match(html,/ON-damaged/);
  assert.match(html,/原文件已保留/);
  assert.doesNotMatch(html,/undefined/);
});

test('范围确认提交全部选择和类别，校验失败保留编辑；应用须显式点击且携带草稿修订号', async t => {
  const dom = new JSDOM('');
  const previous = Object.fromEntries(['window','document','fetch'].map(key=>[key,globalThis[key]]));
  Object.assign(globalThis,{window:dom.window,document:dom.window.document});
  t.after(()=>{Object.assign(globalThis,previous);dom.window.close();});
  dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new dom.window.Event('close'));};
  const second=url+'-child'; let applied=0, fail=true, submitted;
  let job={id:'ON-test',urls:[url],status:'scope_review',stage:'scope',scopeRevision:3,logs:[],pages:[],
    exploration:{rounds:2,fetched:60,stop:'budget',reason:'已到读取边界',gaps:[]},
    limits:{pageBudget:60,maxDepth:3},documents:[{url,title:'指南',status:'read',role:'guide',included:true,origin:'input'},
      {url:second,title:'无关跳链',status:'pending',role:'api',included:true,origin:'link'}]};
  globalThis.fetch=async(endpoint,options)=>{
    if(endpoint==='/api/capabilities')return {ok:true,json:async()=>({features:[{id:'existing',name:'已有包'}]})};
    if(options.method==='POST') {
      submitted=JSON.parse(options.body);
      if(endpoint.endsWith('/confirm')) {
        if(fail)return {ok:false,status:400,json:async()=>({error:'测试校验失败'})};
        job={...job,status:'awaiting_apply',stage:'validate',draftRevision:'draft-1',changes:[{path:'scenarios.json',kind:'修改',before:'old',after:'new'}]};
      } else if(endpoint.endsWith('/apply')) {applied++;job={...job,status:'done',stage:'apply'};}
      return {ok:true,json:async()=>job};
    }
    return {ok:true,json:async()=>endpoint.endsWith('/onboarding')?{jobs:[job]}:job};
  };
  await openCapabilityOnboarding({models:{choices:[]},historyOnly:true});
  const dialog=document.querySelector('dialog');
  assert.equal(dialog.querySelector('[data-onboard-form]'),null);
  assert.equal(dialog.querySelector('h2').textContent,'接入记录');
  assert.ok(dialog.querySelector('[data-onboard-record][aria-pressed="true"]'));
  assert.equal(dialog.querySelector('[data-onboard-continue]').hidden, false);
  dialog.querySelectorAll('[data-doc-url]')[1].querySelector('[data-doc-include]').checked=false;
  dialog.querySelector('[data-onboard-continue]').click();
  await settleUntil(()=>submitted?.revision===3 && !dialog.querySelector('[data-onboard-continue]').disabled);
  assert.equal(submitted.documents.length, 2);
  assert.equal(submitted.documents[1].reason,'用户选择本次不纳入此文档');
  const rows=dialog.querySelectorAll('[data-doc-url]');
  rows[1].querySelector('[data-doc-include]').checked=false;
  rows[1].querySelector('[data-doc-include]').dispatchEvent(new dom.window.Event('change',{bubbles:true}));
  assert.equal(rows[1].querySelector('[data-doc-reason]').value,'用户选择本次不纳入此文档');
  rows[1].querySelector('[data-doc-reason]').value='不属于本次特性';
  rows[0].querySelector('[data-doc-role]').value='practice';
  dialog.querySelector('[data-onboard-confirm]').click();
  await settleUntil(()=>dialog.querySelector('[data-onboard-error]').textContent==='测试校验失败');
  assert.equal(dialog.querySelector('[data-onboard-action-error]').hidden,false);
  assert.equal(dialog.querySelector('[data-onboard-action-error]').textContent,'测试校验失败');
  assert.equal(document.activeElement,dialog.querySelector('[data-onboard-action-error]'));
  await settleUntil(()=>!dialog.querySelector('[data-onboard-confirm]').disabled);
  assert.equal(rows[1].querySelector('[data-doc-reason]').value,'不属于本次特性');
  assert.equal(submitted.revision,3);assert.equal(submitted.documents.length,2);assert.equal(submitted.documents[0].role,'practice');
  fail=false;dialog.querySelector('[data-onboard-confirm]').click();
  await settleUntil(()=>!dialog.querySelector('[data-onboard-apply]').hidden);
  await settleUntil(()=>!dialog.querySelector('[data-onboard-apply]').disabled);
  assert.equal(applied,0);assert.match(dialog.querySelector('[data-onboard-progress]').textContent,/old/);
  dialog.querySelector('[data-onboard-apply]').click();
  await settleUntil(()=>applied===1);assert.equal(submitted.revision,'draft-1');
  await settleUntil(()=>dialog.querySelector('[data-onboard-progress]').textContent.includes('已接入'));
  dialog.querySelector('[data-onboard-close]').click();
});


test('范围卡片默认展开建议与关注项、折叠排除项，模型理由安全转义', () => {
  const html = onboardingProgress({ status: 'scope_review', stage: 'scope', documents: [
    { url, title: '核心指南', status: 'read', included: true, role: 'guide', filter: { category: 'core', reason: '直接相关' } },
    { url: url + '-nav', title: '导航', status: 'read', included: false, role: 'guide', reason: '泛用导航', filter: { category: 'navigation', reason: '<img onerror=evil()>' } },
    { url: url + '-pending', title: '待判断', status: 'failed', included: true, role: 'guide' },
  ] });
  const dom = new JSDOM(html), doc = dom.window.document;
  assert.equal(doc.querySelector('.onboarding-doc-group.include').open, true);
  assert.equal(doc.querySelector('.onboarding-doc-group.attention').open, true);
  assert.equal(doc.querySelector('.onboarding-doc-group.exclude').open, false);
  assert.equal(doc.querySelectorAll('[data-doc-url]').length, 3);
  assert.equal(doc.querySelector('img'), null);
  assert.equal(doc.querySelectorAll('[data-doc-role]').length, 3);
  dom.window.close();
});


test('探索进度区展示当前目标、边界与缺口，收敛不宣称完整覆盖', () => {
  const html = onboardingProgress({ status: 'scope_review', stage: 'scope', featureName: '卡片', limits: {pageBudget:60},
    documents: [], exploration: { rounds: 3, fetched: 20, stop: 'converged', reason: '<img onerror=bad()>', gaps: ['需要补齐API'] } });
  const dom = new JSDOM(html), doc = dom.window.document;
  assert.match(doc.querySelector('.onboarding-exploration').textContent, /模型已收敛/);
  assert.match(doc.querySelector('.onboarding-exploration').textContent, /需要补齐API/);
  assert.match(doc.querySelector('.onboarding-exploration').textContent, /不代表文档已完整覆盖/);
  assert.equal(doc.querySelector('img'), null); dom.window.close();
  const active = onboardingProgress({ status:'running', stage:'explore', documents:[], exploration:{rounds:1,fetched:10,goal:'补齐事件依赖',gaps:[]} });
  assert.match(active, /正在选择下一批文档/); assert.match(active, /补齐事件依赖/);
});

test('接入记录顶部提供取消：执行中停止并轮询完成，待确认和已暂停也可取消', async t => {
  const dom = new JSDOM('');
  const keys = ['window','document','fetch','setTimeout','clearTimeout'];
  const previous = Object.fromEntries(keys.map(k => [k, globalThis[k]]));
  Object.assign(globalThis, { window:dom.window, document:dom.window.document });
  t.after(() => { Object.assign(globalThis, previous); dom.window.close(); });
  dom.window.HTMLDialogElement.prototype.showModal = function(){ this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function(){ this.open = false; this.dispatchEvent(new dom.window.Event('close')); };
  let poll;
  globalThis.setTimeout = fn => { poll = fn; return 1; };
  globalThis.clearTimeout = () => { poll = null; };
  for (const initial of ['running','scope_review','awaiting_apply','cancelled']) {
    let job = { id:'ON-test', urls:[url], status:initial, stage:initial==='running'?'filter':'scope', logs:[], documents:[] };
    const calls = [];
    globalThis.fetch = async (endpoint, options) => {
      if (options.method === 'POST') {
        calls.push(endpoint); job = { ...job, status:initial==='running'?'abandoning':'abandoned' };
      }
      return { ok:true, json:async()=>endpoint.endsWith('/onboarding')?{ jobs:[job] }:job };
    };
    await openCapabilityOnboarding({ models:{choices:[]}, historyOnly:true });
    const dialog = document.querySelector('dialog'), cancel = dialog.querySelector('[data-onboard-abandon]');
    assert.equal(cancel.hidden, false); assert.ok(cancel.closest('.dialog-head'));
    assert.equal(dialog.querySelector('[data-onboard-cancel]').hidden, initial!=='running');
    cancel.click();
    await settleUntil(()=>calls.length && !cancel.disabled && (initial!=='running' || poll));
    assert.ok(calls[0].endsWith('/abandon'));
    if (initial === 'running') { job = { ...job, status:'abandoned' }; const refresh = poll; await refresh(); }
    await settleUntil(()=>dialog.textContent.includes('本次接入已取消'));
    for (const selector of ['[data-onboard-abandon]','[data-onboard-cancel]','[data-onboard-retry]','[data-onboard-rescope]','[data-onboard-apply]']) assert.equal(dialog.querySelector(selector).hidden, true);
    assert.equal(poll, null);
    dialog.querySelector('[data-onboard-close]').click();
  }
});

test('筛选未完成时禁用确认并提示继续筛选，刷新后不被通用按钮解锁逻辑覆盖', async t => {
  const dom=new JSDOM(''), previous=Object.fromEntries(['window','document','fetch'].map(k=>[k,globalThis[k]]));
  Object.assign(globalThis,{window:dom.window,document:dom.window.document});
  t.after(()=>{Object.assign(globalThis,previous);dom.window.close();});
  dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new dom.window.Event('close'));};
  const job={id:'ON-test',urls:[url],status:'scope_review',stage:'scope',scopeRevision:2,documents:[],logs:[],filterWarning:'筛选未完成',exploration:{stop:'filter_error',gaps:[]}};
  let posts=0;
  globalThis.fetch=async(endpoint,options)=>{if(options.method==='POST')posts++;return{ok:true,json:async()=>endpoint.endsWith('/onboarding')?{jobs:[job]}:job};};
  await openCapabilityOnboarding({models:{choices:[]},historyOnly:true});
  const dialog=document.querySelector('dialog'), confirm=dialog.querySelector('[data-onboard-confirm]'), retry=dialog.querySelector('[data-onboard-continue]');
  assert.equal(confirm.disabled,true); assert.equal(retry.textContent,'继续筛选');
  retry.click(); await settleUntil(()=>posts===1&&!retry.disabled);
  assert.equal(confirm.disabled,true); assert.match(dialog.querySelector('[data-onboard-confirm-hint]').textContent,/筛选尚未完成/);
  dialog.querySelector('[data-onboard-close]').click();
});

test('确认被未读文档拦截时就地提示并保留选择，取消勾选后可提交且显示处理中', async t => {
  const dom=new JSDOM(''), keys=['window','document','fetch','setTimeout','clearTimeout'];
  const previous=Object.fromEntries(keys.map(k=>[k,globalThis[k]]));
  Object.assign(globalThis,{window:dom.window,document:dom.window.document});
  t.after(()=>{Object.assign(globalThis,previous);dom.window.close();});
  dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new dom.window.Event('close'));};
  let poll,release,posts=0;
  globalThis.setTimeout=fn=>{poll=fn;return 1;};globalThis.clearTimeout=()=>{poll=null;};
  let job={id:'ON-test',urls:[url],status:'scope_review',stage:'scope',scopeRevision:7,logs:[],scopeConfirmed:false,documents:[
    {url,title:'强相关指南',included:true,status:'read',role:'guide',origin:'input'},
    {url:url+'-unread',title:'待读取候选',included:true,status:'pending',role:'api',depth:4},
  ]};
  globalThis.fetch=async(endpoint,options)=>{
    if(options.method==='POST'){
      posts++;await new Promise(resolve=>release=resolve);
      job={...job,status:'running',stage:'analyze',scopeConfirmed:true};
    }
    return{ok:true,json:async()=>endpoint.endsWith('/onboarding')?{jobs:[job]}:job};
  };
  await openCapabilityOnboarding({models:{choices:[]},historyOnly:true});
  const dialog=document.querySelector('dialog'),confirm=dialog.querySelector('[data-onboard-confirm]'),error=dialog.querySelector('[data-onboard-action-error]');
  assert.match(dialog.querySelector('[data-onboard-confirm-hint]').textContent,/1 篇未读取/);
  confirm.click();
  assert.equal(posts,0);assert.equal(error.hidden,false);assert.match(error.textContent,/待读取候选/);
  assert.equal(document.activeElement,error);
  const checkbox=dialog.querySelectorAll('[data-doc-include]')[1];
  checkbox.checked=false;checkbox.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
  assert.equal(error.hidden,true);assert.doesNotMatch(dialog.querySelector('[data-onboard-confirm-hint]').textContent,/未读取/);
  dialog.scrollTop=400;confirm.click();
  await settleUntil(()=>release);
  assert.equal(confirm.disabled,true);assert.match(confirm.textContent,/正在处理/);assert.equal(confirm.getAttribute('aria-busy'),'true');
  release();await settleUntil(()=>poll&&!dialog.querySelector('[data-onboard-cancel]').disabled);
  assert.equal(posts,1);assert.equal(dialog.scrollTop,0);assert.equal(dialog.querySelector('[data-onboard-scope]').hidden,true);
  dialog.querySelector('[data-onboard-close]').click();
});

test('摘要建模进度展示复用与补读用量，结构缺口安全转义',()=>{
  const html=onboardingProgress({id:'ON-model',status:'waiting',stage:'model',documents:[],modeling:{reusedDocuments:12,limitedSummaries:2,rounds:3,readParts:5,readCharacters:48000,limits:{maxRounds:3,maxCharacters:144000},budgetBlocked:true,gaps:[{field:'criteriaSpec',missing:'<script>不可信资料</script>'}]}});
  const dom=new JSDOM(html);assert.equal(dom.window.document.querySelector('script'),null);
  assert.match(dom.window.document.body.textContent,/复用 12 篇摘要/);assert.match(dom.window.document.body.textContent,/补读 5 个分片/);
  assert.match(dom.window.document.body.textContent,/3\/3 轮/);assert.match(dom.window.document.body.textContent,/criteriaSpec/);
  assert.ok(dom.window.document.querySelector('.onboarding-modeling'));dom.window.close();
});

test('补读额度暂停显示继续补读，点击提交明确续读而无需填写回答',async t=>{
 const dom=new JSDOM('');const keys=['window','document','fetch','setTimeout','clearTimeout'];const previous=Object.fromEntries(keys.map(k=>[k,globalThis[k]]));
 Object.assign(globalThis,{window:dom.window,document:dom.window.document});t.after(()=>{Object.assign(globalThis,previous);dom.window.close()});
 dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true};dom.window.HTMLDialogElement.prototype.close=function(){this.open=false};
 globalThis.setTimeout=()=>1;globalThis.clearTimeout=()=>{};
 let submitted;let job={id:'ON-budget',featureName:'特性',status:'waiting',stage:'model',documents:[],logs:[],createdAt:new Date().toISOString(),modeling:{reusedDocuments:1,limitedSummaries:0,rounds:3,readParts:3,readCharacters:72000,budgetBlocked:true,limits:{maxRounds:3,maxCharacters:144000},gaps:[]}};
 globalThis.fetch=async(endpoint,options={})=>{
  if(options.method==='POST'){submitted=JSON.parse(options.body);job={...job,status:'running'};return {ok:true,json:async()=>job}}
  return {ok:true,json:async()=>endpoint==='/api/capabilities'?{features:[]}:endpoint.endsWith('/onboarding')?{jobs:[job]}:job};
 };
 await openCapabilityOnboarding({models:{choices:[]},historyOnly:true});
 const button=document.querySelector('[data-onboard-supplement]');await settleUntil(()=>!button.hidden);
 assert.equal(document.querySelector('[data-onboard-reply-field]').hidden,true);button.click();
 await settleUntil(()=>submitted);assert.deepEqual(submitted,{continueSupplement:true});
});

test('已取消记录可确认删除，删除后刷新列表和空态',async t=>{
 const dom=new JSDOM('');const keys=['window','document','fetch','setTimeout','clearTimeout'];const previous=Object.fromEntries(keys.map(k=>[k,globalThis[k]]));
 Object.assign(globalThis,{window:dom.window,document:dom.window.document});t.after(()=>{Object.assign(globalThis,previous);dom.window.close()});
 dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true};dom.window.HTMLDialogElement.prototype.close=function(){this.open=false};
 globalThis.setTimeout=()=>1;globalThis.clearTimeout=()=>{};
 let deleted=false;let posts=0;
 const job={id:'ON-delete',featureName:'错误接入',status:'abandoned',documents:[],logs:[]};
 globalThis.fetch=async(endpoint,options={})=>{
  if(options.method==='POST'){assert.ok(endpoint.endsWith('/ON-delete/delete'));posts++;deleted=true;return {ok:true,json:async()=>({deleted:true})}}
  return {ok:true,json:async()=>endpoint==='/api/capabilities'?{features:[]}:endpoint.endsWith('/onboarding')?{jobs:deleted?[]:[job]}:job};
 };
 await openCapabilityOnboarding({models:{choices:[]},historyOnly:true});
 const button=document.querySelector('[data-onboard-delete]');assert.equal(button.hidden,false);
 const panel=document.querySelector('[data-onboard-delete-confirm]');assert.equal(panel.hidden,true);button.click();assert.equal(panel.hidden,false);assert.equal(posts,0);
 document.querySelector('[data-onboard-delete-back]').click();assert.equal(panel.hidden,true);assert.equal(posts,0);
 button.click();document.querySelector('[data-onboard-delete-submit]').click();
 await settleUntil(()=>deleted&&document.querySelector('[data-onboard-records]').textContent.includes('暂无接入记录'));
 assert.equal(document.querySelector('[data-onboard-workspace]').hidden,true);assert.equal(button.hidden,true);assert.equal(posts,1);
});

test('自动恢复与分件生成展示检查点进度，转义当前单元说明',()=>{
 const html=onboardingProgress({id:'ON-generation',status:'running',stage:'generate',documents:[],generation:{mode:'parts',completedUnits:3,recoveries:1,currentUnit:'<img src=x onerror=alert(1)>'},recovery:{attempt:1,maxAttempts:2,reason:'tool_protocol'}});
 const dom=new JSDOM(html);const text=dom.window.document.body.textContent;
 assert.match(text,/分件生成能力包/);assert.match(text,/已完成 3 个生成单元/);assert.match(text,/正在自动恢复 · 第 1\/2 次/);
 assert.equal(dom.window.document.querySelector('img'),null);assert.equal(dom.window.document.querySelector('[aria-current="step"]').textContent,'生成能力包');dom.window.close();
});
