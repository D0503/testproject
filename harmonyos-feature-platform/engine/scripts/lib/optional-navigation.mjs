import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {resolveHdc} from '../list-connected-devices.mjs';
import {parseDevecoLayout} from './deveco-output.mjs';

const execute = promisify(execFile);
export const OPTIONAL_ACTIONS = new Set(['home', 'back', 'longPress', 'drag']);
const locatorValid = value => value && ['id','text','type'].includes(value.by) && typeof value.value === 'string' && value.value.trim();
const pointValid = value => Array.isArray(value) && value.length === 2 && value.every(n => Number.isFinite(n) && n >= 0 && n <= 1);

export function validateOptionalStep(step) {
  const errors = [];
  if (!OPTIONAL_ACTIONS.has(step?.action)) errors.push('未知可选导航动作');
  if (!/^[\w-]+$/.test(step?.stepId || '')) errors.push('新增动作 stepId 只能包含字母、数字、下划线和连字符');
  const directKey = ['home','back'].includes(step.action) && step.method === 'key';
  if ((!directKey || step.captureAfter !== true) && (typeof step?.expectPage !== 'string' || !step.expectPage.trim())) errors.push('新增动作必须填写 expectPage；直接按键可用 captureAfter:true 留图待判断');
  if (step.method !== undefined && (!['home','back'].includes(step.action) || !['key','gesture'].includes(step.method))) errors.push('method 仅支持 home/back 的 key 或 gesture');
  if (step.action === 'longPress' && !locatorValid(step.locator) && !pointValid(step.position)) errors.push('longPress 需要 locator 或归一化 position');
  if (step.action === 'drag' && (!locatorValid(step.locator) && !pointValid(step.from) || !pointValid(step.to))) errors.push('drag 需要 locator/from 和归一化 to');
  if (step.edge !== undefined && !['left','right'].includes(step.edge)) errors.push('edge 只能是 left 或 right');
  if (step.allowKeyFallback !== undefined && typeof step.allowKeyFallback !== 'boolean') errors.push('allowKeyFallback 必须是布尔值');
  return errors;
}

function bounds(value) {
  const numbers = Array.isArray(value) ? value : typeof value === 'string' ? value.match(/-?\d+/g)?.map(Number) : null;
  if (!numbers || numbers.length !== 4 || !numbers.every(Number.isFinite)) return null;
  const [left,top,right,bottom] = numbers;
  return right > left && bottom > top ? {left,top,right,bottom} : null;
}
function nodes(tree) {
  const result = [];
  const visit = value => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) return value.forEach(visit);
    result.push(value.attributes || value);
    for (const [key,item] of Object.entries(value)) if (key !== 'attributes' && typeof item === 'object') visit(item);
  };
  visit(tree);
  return result;
}
export function screenBounds(tree) {
  // Full-screen layout bounds, observed afresh for every action. Never guess a
  // device's resolution when the layout contains no screen-sized root.
  const candidates = nodes(tree).map(n => bounds(n.bounds)).filter(b => b && b.left === 0 && b.top === 0);
  return candidates.sort((a,b) => b.right*b.bottom - a.right*a.bottom)[0] || null;
}
function locate(tree, locator) {
  for (const node of nodes(tree)) {
    const value = String(node[locator.by] ?? '');
    if (locator.by === 'text' ? value.includes(locator.value) : value === locator.value) {
      const box = bounds(node.bounds);
      if (box) return [Math.round((box.left+box.right)/2),Math.round((box.top+box.bottom)/2)];
    }
  }
  return null;
}
const point = (box, value) => [Math.min(box.right-1,Math.round(value[0]*box.right)),Math.min(box.bottom-1,Math.round(value[1]*box.bottom))];

export async function runSystemKey(device, key, env = process.env, commandRunner = execute, support = new Map()) {
  if (!['Home','Back'].includes(key)) throw new Error('只允许 Home/Back 系统按键');
  const hdc = await resolveHdc(env);
  const run = args => commandRunner(hdc,['-t',device,'shell','uitest','uiInput',...args],{env,timeout:10000,maxBuffer:1024*1024,windowsHide:true});
  const identity = hdc + ':' + device;
  if (!support.has(identity)) {
    const help = await run(['help']);
    support.set(identity, /keyEvent/.test(help.stdout + help.stderr));
  }
  if (!support.get(identity)) throw new Error('当前设备未声明支持 UiTest keyEvent');
  const result = await run(['keyEvent',key]);
  if (/\b(error|failed|unsupported)\b/i.test(result.stdout + result.stderr)) throw new Error('系统按键执行失败：'+result.stdout+result.stderr);
  return {command:`hdc -t ${device} shell uitest uiInput keyEvent ${key}`,exitCode:0,...result};
}

export async function runOptionalStep(step, {device, project, run, keyRunner = runSystemKey, record, settle = () => new Promise(r=>setTimeout(r,300))}) {
  const invalid = validateOptionalStep(step);
  if (invalid.length) throw new Error(invalid.join('；'));
  const fail = reason => ({status:'failed',stepId:step.stepId,action:step.action,requiresUserAction:true,reason});
  const layout = async label => {
    const result = await run(['ui','layout','--device',device,'--format','json'],project);
    await record(label,result,'component_tree');
    let tree;
    try { tree = parseDevecoLayout(result.stdout).value; } catch { return null; }
    return result.exitCode === 0 ? {tree,content:JSON.stringify(tree)} : null;
  };
  try {
    if (step.method === 'key') {
      const result = await keyRunner(device, step.action === 'home' ? 'Home' : 'Back');
      await record('key', result, 'device_log');
      if (result.exitCode !== 0) return fail('系统按键执行失败');
      await settle();
      if (step.expectPage && !(await layout('after-key'))?.content.includes(step.expectPage))
        return fail('按键后未找到预期界面：' + step.expectPage);
      return {status:'passed',stepId:step.stepId,action:step.action,expectPageMatched:!!step.expectPage,needsReview:!step.expectPage};
    }
    const before = await layout('before');
    if (!before) return fail('无法读取当前组件树，请用户确认当前界面');
    if (step.action === 'home' && before.content.includes(step.expectPage))
      return {status:'passed',stepId:step.stepId,action:step.action,detail:'当前已在预期桌面，复用现有状态',expectPageMatched:true};
    if (before.content.includes(step.expectPage)) return fail('目标标识在操作前已存在，无法证明本次导航成功；请使用能区分前后状态的 expectPage');
    const box = screenBounds(before.tree);
    if (!box) return fail('组件树中没有可确认的屏幕边界，不猜测手势坐标');
    let args;
    if (step.action === 'home') args = ['ui','swipe','--device',device,...point(box,[0.5,0.998]),...point(box,[0.5,0.42]),'--speed','2000'];
    if (step.action === 'back') {
      const right = step.edge === 'right';
      args = ['ui','swipe','--device',device,...point(box,[right?0.998:0.002,0.5]),...point(box,[right?0.65:0.35,0.5]),'--speed','2000'];
    }
    if (step.action === 'longPress' || step.action === 'drag') {
      const start = step.locator ? locate(before.tree,step.locator) : point(box,step.position || step.from);
      if (!start) return fail('当前组件树中未找到操作目标，请重新定位或由用户操作');
      args = ['ui',step.action === 'longPress'?'longclick':'drag','--device',device,...start];
      if (step.action === 'drag') args.push(...point(box,step.to));
    }
    args = args.map(String);
    const command = await run(args,project);
    await record('gesture',command,'device_log');
    await settle();
    let after = await layout('after');
    let matched = command.exitCode === 0 && after?.content.includes(step.expectPage);
    let fallback = false;
    if (!matched && ['home','back'].includes(step.action) && step.allowKeyFallback === true) {
      const result = await keyRunner(device,step.action === 'home'?'Home':'Back');
      await record('key-fallback',result,'device_log');
      await settle();
      after = await layout('after-key');
      matched = result.exitCode === 0 && after?.content.includes(step.expectPage);
      fallback = true;
    }
    if (!matched) return fail('操作后未找到预期界面：'+step.expectPage+'；停止导航，请用户协助');
    return {status:'passed',stepId:step.stepId,action:step.action,expectPage:step.expectPage,expectPageMatched:true,fallback};
  } catch (error) { return fail(error.message); }
}
