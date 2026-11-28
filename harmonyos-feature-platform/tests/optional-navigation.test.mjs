import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {runOptionalStep, validateOptionalStep, screenBounds, runSystemKey} from '../engine/scripts/lib/optional-navigation.mjs';

const layout = (text, width=1080, height=2400) => JSON.stringify({attributes:{bounds:`[0,0][${width},${height}]`,text},
  children:[{attributes:{id:'card',text:'目标卡片',bounds:'[100,200][300,400]'}}]});
function fixture(step, {before=layout('app'), after=layout('destination'), keyAfter=after}={}) {
  const calls=[], records=[];
  let moved=false, keyed=false;
  const options={device:'fixture-device',project:'/fixture',settle:async()=>{},
    run:async args=>{
      calls.push(args);
      const stdout=args[1]==='layout'?(keyed?keyAfter:moved?after:before):'';
      if(args[1]!=='layout')moved=true;
      return {exitCode:0,stdout,stderr:'',command:args.join(' ')};
    },
    keyRunner:async(device,key)=>{calls.push(['key',device,key]);keyed=true;return {exitCode:0,stdout:'',stderr:'',command:'fixture key'};},
    record:async(...args)=>records.push(args)};
  return {calls,records,run:()=>runOptionalStep(step,options)};
}

test('Home 从当前屏幕底部快速上划，核对结果并保存前后组件树',async()=>{
  const f=fixture({stepId:'home',action:'home',expectPage:'destination'});
  assert.equal((await f.run()).status,'passed');
  assert.deepEqual(f.calls[1],['ui','swipe','--device','fixture-device','540','2395','540','1008','--speed','2000']);
  assert.deepEqual(f.records.map(r=>r[0]),['before','gesture','after']);
  assert.equal(f.calls.some(c=>c[0]==='key'),false);
});
test('Home 已在桌面时复用，不再注入手势',async()=>{
  const f=fixture({stepId:'home',action:'home',expectPage:'destination'},{before:layout('destination')});
  assert.equal((await f.run()).status,'passed');assert.equal(f.calls.length,1);
});
test('Back 侧边内划，适配当前屏幕尺寸和左右边缘',async()=>{
  for(const edge of ['left','right']){
    const f=fixture({stepId:'back',action:'back',edge,expectPage:'destination'},
      {before:layout('app',720,1600)});
    assert.equal((await f.run()).status,'passed');
    assert.deepEqual(f.calls[1].slice(4,8),edge==='left'?['1','800','252','800']:['719','800','468','800']);
  }
});
test('手势失败只有明确允许时才尝试按键，按键后仍检查目标',async()=>{
  const step={stepId:'home',action:'home',expectPage:'destination'};
  const blocked=fixture(step,{after:layout('recent-tasks')});
  assert.equal((await blocked.run()).requiresUserAction,true);
  assert.equal(blocked.calls.some(c=>c[0]==='key'),false);
  const fallback=fixture({...step,allowKeyFallback:true},{after:layout('recent-tasks'),keyAfter:layout('destination')});
  assert.equal((await fallback.run()).fallback,true);
  assert.deepEqual(fallback.calls.find(c=>c[0]==='key'),['key','fixture-device','Home']);
  const stillWrong=fixture({...step,allowKeyFallback:true},{after:layout('app')});
  assert.equal((await stillWrong.run()).status,'failed');
});
test('长按按实际节点定位，拖拽支持归一化起终点',async()=>{
  const press=fixture({stepId:'press',action:'longPress',locator:{by:'id',value:'card'},expectPage:'destination'});
  assert.equal((await press.run()).status,'passed');
  assert.deepEqual(press.calls[1],['ui','longclick','--device','fixture-device','200','300']);
  const drag=fixture({stepId:'drag',action:'drag',from:[0.2,0.3],to:[0.6,0.5],expectPage:'destination'});
  assert.equal((await drag.run()).status,'passed');
  assert.deepEqual(drag.calls[1],['ui','drag','--device','fixture-device','216','720','648','1200']);
});
test('缺少屏幕边界、目标节点或不能区分前后状态时停止，不盲目操作',async()=>{
  const step={stepId:'press',action:'longPress',locator:{by:'id',value:'missing'},expectPage:'destination'};
  for(const before of ['{}',layout('app'),layout('destination')]){
    const f=fixture(step,{before});assert.equal((await f.run()).requiresUserAction,true);
    assert.equal(f.calls.length,1);
  }
  assert.equal(screenBounds({attributes:{bounds:'[30,20][60,80]'}}),null);
});
test('新增动作必须声明目标界面且限制坐标、边缘和 stepId',()=>{
  assert.ok(validateOptionalStep({stepId:'../escape',action:'home'}).length);
  assert.ok(validateOptionalStep({stepId:'press',action:'longPress',position:[2,0],expectPage:'menu'}).length);
  assert.ok(validateOptionalStep({stepId:'back',action:'back',edge:'up',expectPage:'app'}).length);
  assert.equal(validateOptionalStep({stepId:'home',action:'home',expectPage:'launcher'}).length,0);
});
test('明确选择系统按键时直接执行，留图待判断，不依赖空组件树',async()=>{
  const f=fixture({stepId:'home',action:'home',method:'key',captureAfter:true});
  const result=await f.run();
  assert.equal(result.status,'passed');
  assert.equal(result.needsReview,true);
  assert.deepEqual(f.calls,[['key','fixture-device','Home']]);
  assert.ok(validateOptionalStep({stepId:'home',action:'home',method:'key'}).length);
});
test('系统按键只在设备声明支持后执行，只开放 Home/Back 并绑定目标设备',async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'navigation-hdc-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await writeFile(path.join(root,process.platform==='win32'?'hdc.exe':'hdc'),'fixture');
  const env={PATH:root},calls=[];
  const runner=async(command,args,options)=>{
    calls.push(args);assert.equal(options.timeout,10000);
    return {stdout:args.at(-1)==='help'?'keyEvent Home Back':'done',stderr:''};
  };
  await runSystemKey('selected-device','Home',env,runner);
  assert.deepEqual(calls,[['-t','selected-device','shell','uitest','uiInput','help'],
    ['-t','selected-device','shell','uitest','uiInput','keyEvent','Home']]);
  calls.length=0;
  const support=new Map();
  await runSystemKey('selected-device','Home',env,runner,support);
  await runSystemKey('selected-device','Back',env,runner,support);
  assert.equal(calls.filter(args=>args.at(-1)==='help').length,1);
  await assert.rejects(runSystemKey('selected-device','Power',env,runner),/只允许/);
  let count=0;
  await assert.rejects(runSystemKey('selected-device','Back',env,async()=>{
    count++;return {stdout:'unsupported',stderr:''};
  }),/未声明支持/);
  assert.equal(count,1);
});
