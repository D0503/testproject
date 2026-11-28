import { mkdir } from 'node:fs/promises';
import path from 'node:path';

export function safeTaskName(name) {
  const cleaned = String(name || '未命名任务')
    .normalize('NFC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  const shortened = [...cleaned].slice(0, 60).join('') || '未命名任务';
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(shortened) ? '任务_' + shortened : shortened;
}
export function runTimestamp(date = new Date()) {
  const values = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return `${values.year}-${values.month}-${values.day}_${values.hour}${values.minute}${values.second}`;
}
export async function createDeliveryDirectory(root, name, date = new Date(), taskId = null) {
  if (taskId && !/^[A-Za-z0-9_-]+$/.test(taskId)) throw new Error('任务目录 ID 无效');
  const parent = taskId ? path.join(root, 'tasks', taskId) : path.join(root, safeTaskName(name));
  await mkdir(parent, { recursive: true });
  const base = runTimestamp(date);
  for (let attempt = 1; attempt < 10000; attempt++) {
    const candidate = path.join(parent, attempt === 1 ? base : `${base}-${String(attempt).padStart(2, '0')}`);
    try {
      await mkdir(candidate);
      return { directory: candidate, label: path.relative(root, candidate) };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  throw new Error('同一任务名称下的运行目录过多，请更换输出根目录');
}
