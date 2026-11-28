import {taskDemos} from './demo-projects.mjs';
import {realpath} from 'node:fs/promises';
import path from 'node:path';

export const taskProject = task => task.context?.implement?.project ||
  (task.target === 'existing' ? task.project : null);

const canonical = async project => realpath(project);
const overlaps = (left, right) => {
  const relative = path.relative(left, right);
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
};

// Call only inside store.update: conflict detection and acquisition must commit
// together with task state. Signing sessions survive restarts; operation leases do not.
export async function acquireProjectAccess(state, task, kind) {
  if (task.projectAccess)
    throw Object.assign(new Error('该任务正在操作工程，请等待当前操作结束后再试'), {status:409, projectConflict:true});
  const sources = taskDemos(task).map(demo => demo.project);
  if (!sources.length) return;
  const projects = await Promise.all(sources.map(canonical));
  const project = projects[0];
  for (const other of state.tasks) {
    if (other.id === task.id) continue;
    let held = other.projectAccess?.projects || other.signingPreparation?.projects;
    if (!held) {
      const single = other.projectAccess?.project || other.signingPreparation?.project;
      if (single) held = [single];
    }
    if (!held && (other.preparationBusy || ['running', 'pausing', 'cancelling'].includes(other.status)))
      held = taskDemos(other).map(demo => demo.project);
    if (!held?.length) continue;
    const occupied = await Promise.all(held.map(item => canonical(item).catch(() => path.resolve(item))));
    if (projects.some(project => occupied.some(held => overlaps(project, held) || overlaps(held, project)))) {
      throw Object.assign(new Error(`该工程正在被任务“${other.name || other.id}”（${other.id}）${other.signingPreparation ? '准备签名，请先保存或放弃签名准备' : '使用，请等待该任务结束或暂停后再操作'}`), {status:409, projectConflict:true});
    }
  }
  if (kind === 'execution' && task.signingPreparation)
    throw Object.assign(new Error('该任务正在准备原工程签名，请先保存验证设置或放弃签名准备后再执行'), {status:409, projectConflict:true});
  task.projectAccess = {project, projects, kind};
}
