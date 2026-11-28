import { esc } from './ui.js';
export function canCancelTask(t) {
  return ['pending', 'queued', 'running', 'waiting', 'interrupted', 'pausing', 'paused'].includes(t.status);
}
export function canDeleteTask(t) {
  return !['running', 'queued', 'cancelling', 'pausing'].includes(t.status);
}
export function taskRows(list, { selectedTasks, featureOf, badge, progress, labels }) {
  return list
    .map((t) => {
      const stageName = esc(
        t.currentStageId
          ? t.stages?.find((s) => s.id === t.currentStageId)?.name || labels[t.status]
          : labels[t.status],
      );
      const cancelDisabled = !canCancelTask(t) ? 'disabled' : '';
      const deleteDisabled = !canDeleteTask(t) ? 'disabled title="请先取消，等待任务终止后再删除"' : '';
      return (
        `<tr data-key="task-${esc(t.id)}">` +
        `<td class="check-cell"><input type="checkbox" value="${esc(t.id)}" data-select="${esc(t.id)}" aria-label="选择任务 ${esc(t.name)}" ${selectedTasks.has(t.id) ? 'checked' : ''}></td>` +
        `<td><a href="#task/${encodeURIComponent(t.id)}" class="task-name">${esc(t.name)}</a><small class="task-id" title="${esc(t.id)}">${esc(t.id)}</small></td>` +
        `<td>${esc(featureOf(t)?.name || '未指定')}</td>` +
        `<td><span class="badge">${t.mode === 'review' ? '文档审查' : '开发验证'}</span></td>` +
        `<td>${badge(t)}</td>` +
        `<td><div class="progress-caption"><span>${stageName}</span><span>${progress(t)}%</span></div>` +
        `<div class="progress"><span style="width:${progress(t)}%"></span></div></td>` +
        `<td class="muted">${esc(t.date)}</td>` +
        `<td><div class="actions"><a href="#task/${encodeURIComponent(t.id)}">详情</a>` +
        `<button class="btn small" data-cancel="${esc(t.id)}" ${cancelDisabled}>取消</button>` +
        `<button class="btn small danger" data-delete="${esc(t.id)}" ${deleteDisabled}>删除</button></div></td>` +
        `</tr>`
      );
    })
    .join('');
}
