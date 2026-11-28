import {spawn} from 'node:child_process';
import {createCommandOutput} from './command-output.mjs';

export function deviceCommandDiagnostics(result) {
  const text = (result.outputEvents?.length
    ? result.outputEvents.map(event => event.text).join('')
    : `${result.stdout || ''}\n${result.stderr || ''}`);
  let lastStage = 'command';
  if (/Installing artifacts to device/.test(text)) lastStage = 'install';
  if (/Launching .+\//.test(text)) lastStage = 'launch';
  return {lastStage, warnings: text.includes('Ensure the project source is trusted before proceeding.')
    ? ['project_trust_notice'] : [],
    outcome: result.timedOut ? 'timeout' : result.processError ? 'spawn_error'
      : result.exitCode === 0 ? 'succeeded' : 'failed'};
}

export async function installAndLaunch({device,files,bundleName,ability,cwd,run,record}) {
  const install=await run(['device','app','install','--device',device,'--replace',...files],cwd);
  await record('install',install);
  if (install.exitCode!==0)
    return {...install,installExitCode:install.exitCode,diagnostics:{...install.diagnostics,lastStage:'install'}};
  const launch=await run(['device','app','start','--device',device,'--bundle',bundleName,'--ability',ability],cwd);
  await record('launch',launch);
  return {...launch,installExitCode:0,diagnostics:{...launch.diagnostics,lastStage:'launch'}};
}

// No interactive input, shell interpolation, or unbounded child lifetime.
export function runDeviceCommand(command, args, {cwd, env = process.env, timeoutMs = 15000,
  killGraceMs = 1000, spawnProcess = spawn} = {}) {
  return new Promise(resolve => {
    const startedAt = new Date().toISOString(), output = createCommandOutput();
    const grouped = process.platform !== 'win32';
    let timedOut = false, processError, closed = false, timer, forceTimer;
    const child = spawnProcess(command, args, {cwd, env, shell:false, windowsHide:true,
      detached:grouped, stdio:['ignore','pipe','pipe']});
    const kill = signal => {
      if (!grouped && child.pid) {
        const killer=spawn('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
        killer.on('error',()=>child.kill(signal));
        return;
      }
      if (grouped && child.pid) {
        try {process.kill(-child.pid, signal); return;} catch {}
      }
      child.kill(signal);
    };
    // The platform may terminate the enclosing verification script. Detached
    // CLI wrappers must not outlive it and continue device operations.
    const onTerminate=()=>{kill('SIGKILL');process.exit(143);};
    const onInterrupt=()=>{kill('SIGKILL');process.exit(130);};
    process.once('SIGTERM',onTerminate);process.once('SIGINT',onInterrupt);
    child.stdout?.setEncoding('utf8'); child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', chunk => output.record('stdout',chunk));
    child.stderr?.on('data', chunk => output.record('stderr',chunk));
    child.on('error', error => {processError=error.message; output.record('process',error.message);});
    child.on('close', (code,signal) => {
      closed=true; clearTimeout(timer);
      process.removeListener('SIGTERM',onTerminate);process.removeListener('SIGINT',onInterrupt);
      // Kill any descendants left by the timed-out wrapper, even if it exits first.
      if (!timedOut) clearTimeout(forceTimer);
      const result = {startedAt, endedAt:new Date().toISOString(), ...output.snapshot(),
        command:[command,...args].join(' '), exitCode:timedOut || processError ? null : code,
        signal, timedOut, timeoutMs, processError:processError || null};
      resolve({...result, diagnostics:deviceCommandDiagnostics(result)});
    });
    timer=setTimeout(() => {
      if (closed) return;
      timedOut=true; kill('SIGTERM');
      forceTimer=setTimeout(() => kill('SIGKILL'),killGraceMs);
    },timeoutMs);
  });
}
