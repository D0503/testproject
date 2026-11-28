// 纯展示映射：任务状态中文标签。
// 阶段名称、设置默认值、模型默认值由后端 GET /api/meta 提供（app.js 启动时加载）。
export const labels = {
  running: '运行中',
  waiting: '待处理',
  done: '已完成',
  failed: '失败',
  cancelled: '已取消',
  pending: '待执行',
  queued: '排队中',
  interrupted: '已中断',
  cancelling: '正在终止',
  pausing: '待阶段完成后暂停',
  paused: '已暂停',
};
// 状态筛选的粗粒度分组（徽章仍显示精确状态）：进行中 / 待处理 / 终态。
export const filterGroups = {
  '': '全部状态',
  active: '进行中',
  attention: '待处理',
  done: '已完成',
  failed: '失败',
  stopped: '已终止',
};
export function statusGroup(status) {
  if (['queued', 'running', 'cancelling', 'pausing'].includes(status)) return 'active';
  if (['pending', 'waiting', 'paused'].includes(status)) return 'attention';
  if (status === 'done') return 'done';
  if (status === 'failed') return 'failed';
  if (['cancelled', 'interrupted'].includes(status)) return 'stopped';
  return '';
}
