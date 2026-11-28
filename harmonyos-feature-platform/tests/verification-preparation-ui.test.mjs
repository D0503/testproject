import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {openVerificationPreparation} from '../dist/verification-preparation.js';

test('验证设置不代选设备，签名配置自动识别且无需输入路径和名称',async t=>{
  const dom=new JSDOM('<dialog id="createDialog"></dialog>');
  const previous=Object.fromEntries(['window','document','fetch','FormData'].map(key=>[key,globalThis[key]]));
  Object.assign(globalThis,{window:dom.window,document:dom.window.document,FormData:dom.window.FormData});
  t.after(()=>{Object.assign(globalThis,previous);dom.window.close();});
  dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;};
  let submitted,saved=0;
  globalThis.fetch=async(endpoint,options)=>({ok:true,json:async()=>{
    if(options.method==='PUT'){submitted=JSON.parse(options.body);return {};}
    if(endpoint.endsWith('/signing-workspace'))return {project:'/local/project',profile:'/local/project/build-profile.json5'};
    if(options.method==='POST')return {environment:{ok:true,effective:{studio:'/Applications/DevEco-Studio.app'}},candidates:[{selectionId:'ABC123',name:'<img src=x onerror=bad()>',serial:'ABC123'}]};
    return {};
  }});
  await openVerificationPreparation('HE-test',async()=>{saved++;});
  const form=document.querySelector('form');
  form.elements.kind.value='real-device';form.elements.kind.onchange();
  await document.querySelector('#inspectVerification').onclick({target:document.querySelector('#inspectVerification')});
  assert.equal(form.elements.selectionId.value,'');
  assert.equal(document.querySelector('img'),null);
  assert.equal(form.querySelector('input[type=password]'),null);
  assert.equal(form.elements.signingSource,undefined);assert.equal(form.elements.signingName,undefined);
  form.elements.selectionId.value='ABC123';
  const prepare=document.querySelector('#createSigningWorkspace');
  await prepare.onclick({target:prepare});
  assert.match(document.querySelector('#signingWorkspaceHint').textContent,/自动识别签名/);
  await form.onsubmit({preventDefault(){}});
  assert.equal(submitted.selectionId,'ABC123');assert.equal(submitted.signingSource,undefined);assert.equal(submitted.signingName,undefined);assert.equal(submitted.confirmSigning,true);assert.equal(saved,1);
  assert.equal(document.querySelector('dialog').open,false);
});

test('验证设置自动检查并恢复已确认设备，无需点击检查即可保存复用',async t=>{
  const dom=new JSDOM('<dialog id="createDialog"></dialog>');
  const previous=Object.fromEntries(['window','document','fetch','FormData'].map(key=>[key,globalThis[key]]));
  Object.assign(globalThis,{window:dom.window,document:dom.window.document,FormData:dom.window.FormData});
  t.after(()=>{Object.assign(globalThis,previous);dom.window.close();});
  dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;};
  let checks=0,submitted;
  globalThis.fetch=async(endpoint,options)=>({ok:true,json:async()=>{
    if(options.method==='PUT'){submitted=JSON.parse(options.body);return {};}
    if(options.method==='POST'){
      checks++;
      return {environment:{ok:true},candidates:[{selectionId:'Phone',name:'Phone',serial:'emu-1'}]};
    }
    return {kind:'emulator',device:{selectionId:'Phone',serial:'emu-1'},signing:{status:'configured'}};
  }});
  await openVerificationPreparation('HE-test',async()=>{});
  assert.equal(checks,1);
  assert.equal(document.querySelector('h2').textContent,'验证设置');
  const form=document.querySelector('form');
  assert.equal(form.elements.selectionId.value,'Phone');
  assert.equal(form.elements.keepSigning,undefined);
  await form.onsubmit({preventDefault(){}});
  assert.equal(submitted.selectionId,'Phone');assert.equal(submitted.confirmSigning,false);
  assert.equal(document.querySelector('dialog').open,false);
});

test('签名准备重新打开仍显示占用，可显式放弃，关闭弹窗不释放工程', async t => {
  const dom = new JSDOM('<dialog id="createDialog"></dialog>');
  const previous = Object.fromEntries(['window','document','fetch','FormData'].map(key => [key, globalThis[key]]));
  Object.assign(globalThis, {window:dom.window, document:dom.window.document, FormData:dom.window.FormData});
  t.after(() => {Object.assign(globalThis, previous); dom.window.close();});
  dom.window.HTMLDialogElement.prototype.showModal = function () {this.open = true;};
  dom.window.HTMLDialogElement.prototype.close = function () {this.open = false;};
  const calls = [], notifications = [];
  globalThis.fetch = async (endpoint, options) => ({ok:true, json:async () => {
    calls.push({endpoint, method:options.method});
    if (options.method === 'POST') return {environment:{ok:true}, candidates:[]};
    if (options.method === 'DELETE') return {released:true};
    return {signingPreparation:{project:'/local/project'}};
  }});
  await openVerificationPreparation('HE-test', async result => notifications.push(result));
  assert.equal(document.querySelector('#abandonSigningWorkspace').hidden, false);
  assert.match(document.querySelector('#signingWorkspaceHint').textContent, /关闭弹窗仍保留占用/);
  document.querySelector('dialog').close();
  assert.equal(calls.some(call => call.method === 'DELETE'), false);
  await openVerificationPreparation('HE-test', async result => notifications.push(result));
  await document.querySelector('#abandonSigningWorkspace').onclick();
  assert.equal(calls.filter(call => call.method === 'DELETE').length, 1);
  assert.ok(calls.find(call => call.method === 'DELETE').endpoint.endsWith('/signing-workspace'));
  assert.equal(document.querySelector('#abandonSigningWorkspace').hidden, true);
  assert.match(document.querySelector('#signingWorkspaceHint').textContent, /已发生的修改保留/);
  assert.deepEqual(notifications, [{abandonedSigning:true}]);
});
