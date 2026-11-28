import test from 'node:test';
import assert from 'node:assert/strict';
import {runDeviceCommand,deviceCommandDiagnostics} from '../engine/scripts/lib/device-command.mjs';

test('设备命令关闭输入，普通信任警告不改变成功状态',async()=>{
  const result=await runDeviceCommand(process.execPath,['-e',`process.stdin.on('end',()=>{console.error('Ensure the project source is trusted before proceeding.');console.log('Installing artifacts to device emu...');});process.stdin.resume();`]);
  assert.equal(result.exitCode,0);
  assert.equal(result.timedOut,false);
  assert.deepEqual(result.diagnostics,{lastStage:'install',warnings:['project_trust_notice'],outcome:'succeeded'});
  assert.deepEqual(result.outputEvents.map(item=>item.sequence),result.outputEvents.map((_,i)=>i+1));
});
test('设备命令超时显式记录且终止忽略TERM的子进程',async()=>{
  const before=Date.now();
  const result=await runDeviceCommand(process.execPath,['-e',`process.on('SIGTERM',()=>{});setInterval(()=>{},100);`],{timeoutMs:200,killGraceMs:100});
  assert.equal(result.exitCode,null);assert.equal(result.timedOut,true);
  assert.equal(result.diagnostics.outcome,'timeout');assert.ok(Date.now()-before<3000);
});
test('启动错误与信任提示严格区分，启动阶段有独立归因',async()=>{
  const result=await runDeviceCommand('/definitely/missing/harmony-device-cli',[],{timeoutMs:200});
  assert.equal(result.diagnostics.outcome,'spawn_error');assert.equal(result.exitCode,null);
  assert.equal(deviceCommandDiagnostics({exitCode:1,stdout:'Installing artifacts to device e...\nLaunching bundle/EntryAbility...'}).lastStage,'launch');
});

test('安装失败不启动；启动失败仍保留安装成功事实及独立记录',async()=>{
  const {installAndLaunch}=await import('../engine/scripts/lib/device-command.mjs');
  const calls=[],records=[];
  const options={device:'emu',files:['/signed.hap'],bundleName:'com.example',ability:'EntryAbility',cwd:'/project',
    record:async(stage,result)=>records.push([stage,result.exitCode])};
  const failedInstall=await installAndLaunch({...options,run:async args=>{calls.push(args);return {exitCode:1};}});
  assert.equal(calls.length,1);assert.equal(failedInstall.diagnostics.lastStage,'install');
  calls.length=0;records.length=0;
  const failedLaunch=await installAndLaunch({...options,run:async args=>{calls.push(args);return {exitCode:args[2]==='install'?0:null,timedOut:args[2]==='start'};}});
  assert.deepEqual(records,[['install',0],['launch',null]]);
  assert.equal(failedLaunch.installExitCode,0);assert.equal(failedLaunch.timedOut,true);
  assert.equal(failedLaunch.diagnostics.lastStage,'launch');
  assert.deepEqual(calls[1],['device','app','start','--device','emu','--bundle','com.example','--ability','EntryAbility']);
});
