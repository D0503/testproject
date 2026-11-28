// 交付产物的分组展示：json/md 同名配对为一行，类型徽章 + 友好名称，交付包独立。
// 交付报告页与任务详情"资料与产物"共用；类型中文名由 /api/meta 的 artifactTypes 下发。
import { esc } from './ui.js';

export function groupArtifacts(artifacts) {
  const rows = new Map();
  const zips = [];
  for (const artifact of artifacts) {
    if (artifact.format === 'zip') {
      zips.push(artifact);
      continue;
    }
    const base = artifact.name.replace(/\.(json|md)$/, '');
    const key = `${artifact.type}:${base}`;
    const row = rows.get(key) || { type: artifact.type, baseName: base, files: {} };
    row.files[artifact.format] = artifact;
    rows.set(key, row);
  }
  return { reports: [...rows.values()], zips };
}

export function artifactRows(taskId, artifacts, typeLabels = {}) {
  const { reports, zips } = groupArtifacts(artifacts);
  const label = (type) => typeLabels[type] || type;
  const badge = (type) => `<span class="badge">${esc(label(type))}</span>`;
  const reportHtml = reports.map((row) => {
    const preview = row.files.md || row.files.json;
    const formats = ['json', 'md']
      .filter((format) => row.files[format])
      .map(
        (format) =>
          `<a class="btn small" href="/api/tasks/${encodeURIComponent(taskId)}/artifacts/${row.files[format].id}">${format.toUpperCase()}</a>`,
      )
      .join('');
    return (
      `<div class="artifact-row"><div>${badge(row.type)} <strong>${esc(label(row.type))}</strong>` +
      `<small class="muted"> ${esc(row.baseName)}</small></div>` +
      `<div class="actions"><button class="btn small" data-preview-task="${esc(taskId)}" data-artifact="${preview.id}">预览</button>${formats}</div></div>`
    );
  });
  const zipHtml = zips.map(
    (zip) =>
      `<div class="artifact-row"><div>${badge(zip.type)} <strong>${esc(label(zip.type))}</strong>` +
      `<small class="muted"> ${esc(zip.name)}</small></div>` +
      `<div class="actions"><a class="btn small" href="/api/tasks/${encodeURIComponent(taskId)}/artifacts/${zip.id}">下载 ZIP</a></div></div>`,
  );
  return reportHtml.join('') + zipHtml.join('');
}
