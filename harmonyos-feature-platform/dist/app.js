import { enhanceMarkdown } from './markdown-renderer.js';
import { openSkillEditor } from './skill-editor.js';
import { openCapabilityOnboarding } from './capability-onboarding.js';
import { selectedModel, modelDatalist, modelCatalogStatus } from './task-model-choice.js';
import { renderTaskDetail } from './task-detail.js';
import { openVerificationPreparation } from './verification-preparation.js';
import { appView, patchHTML } from './dom-patch.js';
import { createLogPanel } from './log-panel.js';
import { renderCapabilityView } from './capabilities.js';
import { $, esc, displayDate, icon } from './ui.js';
import { api } from './api.js';
import { showChecks, markdown, jsonView } from './reports.js';
import { artifactRows } from './artifact-list.js';
import { installDropdown } from './dropdown.js';

installDropdown();
import { labels, filterGroups, statusGroup } from './task-model.js';
import { canCancelTask, canDeleteTask, taskRows } from './task-table.js';

// 平台元数据（阶段目录、设置默认值与可选项、模型选项）统一来自后端 /api/meta，前端只负责展示。
let meta = {
  stages: { review: [], development: [] },
  settingsDefaults: {},
  settingsOptions: { backend: [], concurrency: [] },
  models: { choices: [], defaults: {} },
};
async function refreshMeta() {
  meta = await api('/api/meta');
}
let features = [],
  capabilityError = '';
async function refreshCapabilities() {
  try {
    const response = await fetch('/api/capabilities', { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok || !Array.isArray(data.features)) throw new Error(data.error || '能力目录响应无效');
    features = data.features;
    capabilityError = '';
  } catch (error) {
    features = [];
    capabilityError = error.message;
  }
}
await refreshCapabilities();
function capabilityNotice() {
  return capabilityError
    ? `<div class="notice"><strong>能力加载失败</strong><span>${esc(capabilityError)}</span><button class="btn small" data-action="refresh-capabilities">重新读取</button></div>`
    : '';
}
function featureSymbol(f) {
  return icon({ 'immersive-light': 'layers', 'easygo-parallel': 'columns', 'live-form': 'card', 'float-view': 'window' }[f.id]);
}
function featureDescription(f) {
  return f.description || `已注册 ${f.scenarios.length} 个场景，按目标选择场景并创建开发验证任务。`;
}

let taskRequest = 0;
let tasks = [],
  settings = {},
  backendError = '',
  selectedTasks = new Set();
async function refreshTasks() {
  const request = ++taskRequest;
  const data = { tasks: [] };
  let offset = 0;
  for (;;) {
    const page = await api('/api/tasks?summary=1&limit=200&offset=' + offset);
    data.tasks.push(...page.tasks);
    if (!page.hasMore) break;
    offset += page.tasks.length;
  }
  if (location.hash.startsWith('#task/')) {
    const id = decodeURIComponent(location.hash.slice(6));
    const detail = await api('/api/tasks/' + encodeURIComponent(id));
    detail.activity = data.tasks.find(t => t.id === id)?.activity;
    const index = data.tasks.findIndex(t => t.id === id);
    if (index >= 0) data.tasks[index] = detail;
  }
  if (request !== taskRequest) return;
  tasks = data.tasks.map((t) => ({ ...t, date: displayDate(t.createdAt) }));
  const known = new Set(tasks.map((t) => t.id));
  selectedTasks = new Set([...selectedTasks].filter((id) => known.has(id)));
}
try {
  await Promise.all([refreshMeta(), refreshTasks(), api('/api/settings').then((value) => (settings = value))]);
} catch (error) {
  backendError = error.message;
}
let filter = { query: '', status: '', mode: '' },
  detailTab = 'logs';
const featureOf = (t) => features.find((f) => f.id === t.feature);
const badge = (t) => `<span class="badge ${esc(t.status)}">${esc(labels[t.status] || t.status)}</span>`;
function toast(message) {
  $('#toast').textContent = message;
  $('#toast').style.display = 'block';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => ($('#toast').style.display = 'none'), 3200);
}
function confirmDialog({ title, message, confirmText = '确认' }) {
  return new Promise((resolve) => {
    const dialog = $('#confirmDialog');
    dialog.innerHTML =
      `<div class="dialog-head"><div><h2 id="confirmTitle">${esc(title)}</h2></div>` +
      `<button type="button" class="close" data-close="confirmDialog" aria-label="关闭">${icon('close')}</button></div>` +
      `<div class="dialog-body"><p>${message}</p><div class="dialog-actions">` +
      `<button type="button" class="btn" data-confirm="no">取消</button>` +
      `<button type="button" class="btn danger solid" data-confirm="yes">${esc(confirmText)}</button></div></div>`;
    dialog.onclose = () => resolve(false);
    dialog.querySelector('[data-confirm="yes"]').addEventListener('click', () => {
      dialog.onclose = null;
      dialog.close();
      resolve(true);
    });
    dialog.querySelector('[data-confirm="no"]').addEventListener('click', () => dialog.close());
    dialog.showModal();
  });
}
function download(name, text, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function head(title, description, buttons = '') {
  return `<div class="page-head"><div><div class="eyebrow">HARMONYOS / LOCAL WORKSPACE</div><h1>${title}</h1><p>${description}</p></div><div class="actions">${buttons}</div></div>`;
}
function notice() { return ''; }
function updateConnectionStatus() {
  const status = $('#connectionStatus');
  status.classList.toggle('disconnected', Boolean(backendError));
  status.querySelector('span').textContent = backendError ? '本地服务连接失败' : '本地服务已连接';
  const alert = $('#connectionAlert');
  alert.hidden = !backendError;
  if (backendError) patchHTML(alert,
    `<div class="notice connection-error"><span>${icon('alert')}</span><div><strong>本地服务连接失败</strong><p>${esc(backendError)}</p></div>` +
    `<button class="btn small right" data-action="retry-connection">重试连接</button></div>`);
}
const checkHead = '<th class="check-cell"><input type="checkbox" data-select-all aria-label="全选当前列表"></th>';
const emptyRow = (text, hint = '尝试更换关键词或重置筛选。') =>
  `<tr><td colspan="8"><div class="empty"><h3>${text}</h3>${hint}</div></td></tr>`;
const batchBar = '<div class="batch-bar" hidden></div>';
function syncSelectionUI() {
  for (const table of document.querySelectorAll('table')) {
    const boxes = [...table.querySelectorAll('input[data-select]')];
    const master = table.querySelector('input[data-select-all]');
    if (!master) continue;
    if (!boxes.length) {
      master.checked = false;
      master.indeterminate = false;
      master.disabled = true;
      continue;
    }
    const picked = boxes.filter((b) => selectedTasks.has(b.value)).length;
    master.disabled = boxes.length === 0;
    master.checked = picked > 0 && picked === boxes.length;
    master.indeterminate = picked > 0 && picked < boxes.length;
  }
  for (const bar of document.querySelectorAll('.batch-bar')) {
    bar.hidden = !selectedTasks.size;
    if (selectedTasks.size)
      patchHTML(
        bar,
        `<strong>已选 ${selectedTasks.size} 个任务</strong><button class="btn small" data-batch="cancel">批量取消</button>` +
          `<button class="btn small danger" data-batch="delete">批量删除</button>` +
          `<button class="btn small" data-action="clear-selection">清除选择</button>`,
      );
  }
}
function stagesFor(t) {
  return (meta.stages[t.mode] || []).map((stage) => stage.name);
}
function progress(t) {
  return Math.min(100, Math.round((t.stage / stagesFor(t).length) * 100));
}
function renderTasks() {
  // 统计口径与状态筛选分组一致：进行中=排队/运行/终止中/暂停中，待处理=未开始/等回答/已暂停。
  const counts = [
    tasks.length,
    ...['active', 'attention', 'done', 'failed'].map((g) => tasks.filter((t) => statusGroup(t.status) === g).length),
  ];
  const buttons =
    `<button class="btn" data-action="export">${icon('download')} 导出任务</button>`;
  const stats = ['全部任务', '进行中', '待处理', '已完成', '失败']
    .map(
      (n, i) =>
        `<div class="stat"><span class="stat-symbol">${icon(['layers', 'play', 'clock', 'check', 'alert'][i])}</span><div><strong>${counts[i]}</strong><small>${n}</small></div></div>`,
    )
    .join('');
  const statusOptions = Object.entries(filterGroups)
    .filter(([value]) => value)
    .map(([v, n]) => `<option value="${v}" ${filter.status === v ? 'selected' : ''}>${n}</option>`)
    .join('');
  const toolbar =
    `<div class="toolbar"><input class="search" id="search" aria-label="搜索任务" placeholder="搜索任务名称、编号或特性…" value="${esc(filter.query)}">` +
    `<select id="statusFilter" aria-label="筛选状态"><option value="">${filterGroups['']}</option>${statusOptions}</select>` +
    `<select id="modeFilter" aria-label="筛选模式"><option value="">全部模式</option>` +
    `<option value="development" ${filter.mode === 'development' ? 'selected' : ''}>开发验证</option>` +
    `<option value="review" ${filter.mode === 'review' ? 'selected' : ''}>文档审查</option></select>` +
    `<button class="btn small" data-action="reset-filter">重置筛选</button><span class="count" id="resultCount"></span></div>`;
  const tableHead = `<tr>${checkHead}<th>任务名称 / 编号</th><th>特性</th><th>任务模式</th><th>状态</th><th>执行进度</th><th>创建时间</th><th>操作</th></tr>`;
  appView().html =
    head('全部任务', '查看全部审查与开发验证任务，支持搜索筛选、批量操作与导出。', buttons) +
    notice() +
    `<section class="stats" aria-label="任务统计">${stats}</section>` +
    `<section class="panel"><div class="panel-head"><h2>任务列表</h2><span class="muted" style="font-size:12px">本地服务器保存</span></div>` +
    `${toolbar}${batchBar}<div class="table-wrap"><table><thead>${tableHead}</thead><tbody id="taskBody">${filteredRows()}</tbody></table></div></section>`;
  applyFilter();
  $('#search').oninput = (e) => {
    filter.query = e.target.value;
    selectedTasks.clear();
    applyFilter();
  };
  $('#statusFilter').onchange = (e) => {
    filter.status = e.target.value;
    selectedTasks.clear();
    applyFilter();
  };
  $('#modeFilter').onchange = (e) => {
    filter.mode = e.target.value;
    selectedTasks.clear();
    applyFilter();
  };
}
function filteredTasks() {
  return tasks.filter(
    (t) =>
      (!filter.status || statusGroup(t.status) === filter.status) &&
      (!filter.mode || t.mode === filter.mode) &&
      `${t.id} ${t.name} ${featureOf(t)?.name}`.toLowerCase().includes(filter.query.toLowerCase()),
  );
}
function filteredRows() {
  const list = filteredTasks();
  return list.length
    ? taskRows(list, { selectedTasks, featureOf, badge, progress, labels })
    : emptyRow('没有符合条件的任务');
}
function applyFilter() {
  patchHTML($('#taskBody'), filteredRows());
  $('#resultCount').textContent = `显示 ${filteredTasks().length} / ${tasks.length} 个任务`;
  syncSelectionUI();
}
function renderMode(mode) {
  const review = mode === 'review',
    list = tasks.filter((t) => t.mode === mode);
  const introTitle = review
    ? '资料输入 → 质量审查 → 证据核验 → 报告交付'
    : '场景解析 → 官网冻结 → 判据提取 → 代码实施 → 构建运行 → 报告交付';
  const introText = review
    ? '资料为可选补充项；支持官网链接、本地文档或目录，也可直接描述审查目标。'
    : '支持独立 Demo 与现有工程；场景可以多选，验证环境分别选择。';
  const intro =
    `<section class="panel mode-intro"><div class="panel-body"><div class="mode-intro-title">` +
    `<span class="feature-icon">${icon(review ? 'document' : 'layers')}</span><div><h2>${introTitle}</h2><p class="muted">${introText}</p></div>` +
    `</div></div></section>`;
  const featureCards = features.length
    ? features
        .map(
          (f) =>
            `<div class="feature-mini"><span class="feature-icon">${featureSymbol(f)}</span>` +
            `<div><h3>${esc(f.name)}</h3><small>${f.scenarios.length} 个场景 · ${f.status === 'ready' ? '已就绪' : '待就绪'}</small></div>` +
            `<button class="link-btn" data-feature="${esc(f.id)}" ${f.status !== 'ready' ? 'disabled' : ''}>选择场景 ${icon('arrow')}</button></div>`,
        )
        .join('')
    : '<p class="muted">暂无可用注册能力，请检查能力注册表后重新读取。</p>';
  const picker = review
    ? ''
    : `<section class="panel" style="margin:20px 0"><div class="panel-head"><h2>选择开发能力</h2>` +
      `<button class="btn small" data-action="refresh-capabilities">↻ 重新读取能力</button></div>` +
      `<div class="panel-body feature-list">${featureCards}</div></section>`;
  const emptyRow = `<tr><td colspan="8"><div class="empty"><h3>暂无${review ? '审查' : '开发验证'}任务</h3>点击上方按钮创建任务。</div></td></tr>`;
  const tableHead = `<tr>${checkHead}<th>任务名称 / 编号</th><th>特性</th><th>任务模式</th><th>状态</th><th>执行进度</th><th>创建时间</th><th>操作</th></tr>`;
  const rows = list.length ? taskRows(list, { selectedTasks, featureOf, badge, progress, labels }) : emptyRow;
  appView().html =
    head(
      review ? '文档审查' : '特性开发验证',
      review ? '创建并管理文档审查任务，跟踪审查流程与质量结论。' : '选择注册能力与验证场景，自动完成开发、构建与设备验证。',
      `<button class="btn primary" data-action="create-${mode}">${icon('plus')} ${review ? '新建文档审查' : '新建开发验证'}</button>`,
    ) +
    notice() +
    capabilityNotice() +
    intro +
    picker +
    `<section class="panel" style="margin-top:20px"><div class="panel-head">` +
    `<h2>${review ? '文档审查任务' : '开发验证任务'}</h2><span class="muted" id="modeTaskCount">${list.length} 个任务</span></div>` +
    `${batchBar}<div class="table-wrap"><table><thead>${tableHead}</thead><tbody>${rows}</tbody></table></div></section>`;
}
function renderCapabilities() {
  renderCapabilityView({ features, head, notice, capabilityNotice, featureSymbol, featureDescription });
}
let stageLogFilter = '';
const logPanel = createLogPanel({
  request: api,
  isCurrent: (id) => location.hash === '#task/' + id && detailTab === 'logs',
  output: () => $('#logOutput'),
  moreButton: () => $('#loadMoreLogs'),
  statusElement: () => $('#logStatus'),
  followButton: () => $('#followLogs'),
});
const logCache = logPanel.caches;
const loadTaskLogs = (id) => logPanel.read(id);
function renderDetail(id) {
  renderTaskDetail({
    task: tasks.find((t) => t.id === id),
    settings,
    head,
    notice,
    badge,
    featureOf,
    stagesFor,
    detailTab,
    stageLogFilter,
    logCache,
    artifactTypes: meta.artifactTypes,
  });
}
function renderReports() {
  const entries = tasks.filter((t) => t.artifacts.length);
  const bodies = entries.length
    ? entries
        .map((t) => {
          return (
            `<div class="panel-body report-entry"><div class="report-entry-head">` +
            `<a class="task-name" href="#task/${t.id}">${esc(t.name)}</a>` +
            `<span class="muted">${esc(labels[t.status] || t.status)} · ${esc(t.date)}</span>` +
            `<a class="btn small" href="#task/${t.id}">任务详情</a></div>` +
            artifactRows(t.id, t.artifacts, meta.artifactTypes) +
            `</div>`
          );
        })
        .join('')
    : '<div class="empty"><h3>暂无报告</h3>完成任务并通过报告校验后，交付结果会显示在这里。</div>';
  appView().html =
    head('交付报告', '查看已完成任务通过契约校验后交付的报告。') +
    notice() +
    `<section class="panel"><div class="panel-head"><h2>交付结果</h2></div>${bodies}</section>`;
}
// 设置页"模型预设"行：名称 + provider/model + 删除按钮。
const modelChoiceRow = (choice = { id: '', label: '' }) =>
  `<div class="model-choice-row">` +
  `<input data-choice-label maxlength="40" placeholder="显示名称，如 GLM5.3 高速版" value="${esc(choice.label || '')}" aria-label="预设名称">` +
  `<input data-choice-id list="opencodeModelList" placeholder="选择或输入 provider/model" value="${esc(choice.id || '')}" aria-label="预设模型">` +
  `<button type="button" class="btn small danger" data-action="remove-model-choice">删除</button></div>`;
function renderSettings() {
  const toolRows = [
    ['Node.js', '运行平台服务与能力脚本'],
    ['DevEco SDK / ohpm / Hvigor', '构建鸿蒙工程'],
    ['hdc / 验证设备', '连接设备、安装与采集'],
    ['签名配置', '真机安装前检查'],
  ]
    .map(
      ([n, d]) =>
        `<div class="tool-row"><span class="feature-icon">⌘</span><div><h3>${n}</h3><small>${d}</small></div><span class="badge">未检测</span></div>`,
    )
    .join('');
  const backendOptions = meta.settingsOptions.backend
    .map((n) => `<option ${settings.backend === n ? 'selected' : ''}>${n}</option>`)
    .join('');
  const concurrencyOptions = meta.settingsOptions.concurrency
    .map((n) => `<option ${settings.concurrency === n ? 'selected' : ''}>${n}</option>`)
    .join('');
  appView().html =
    head('环境设置', '检测工具链环境，配置 AI 执行模型与工作区输出，保存后生效。') +
    `<div class="settings-grid"><aside class="settings-menu panel"><a href="#toolchain">工具链环境</a>` +
    `<a href="#modelSettings">AI 执行配置</a><a href="#workspaceSettings">工作区与输出</a></aside><form id="settingsForm">` +
    `<section class="panel settings-section" id="toolchain"><div class="panel-head"><h2>工具链环境</h2>` +
    `<button type="button" class="btn small" data-action="detect">检测环境</button></div>` +
    `<div class="panel-body"><div class="notice">${icon('info')} 检查 CLI、能力工程、目录权限及工具链。` +
    `模型认证、设备与签名有效性由执行阶段确认。</div>${toolRows}</div></section>` +
    `<section class="panel settings-section" id="modelSettings"><div class="panel-head"><h2>AI 执行配置</h2>` +
    `<span class="muted" style="font-size:12px">仅保存非敏感配置</span></div><div class="panel-body form-grid">` +
    `<label class="field">执行后端<select name="backend">${backendOptions}</select></label>` +
    `<div class="field wide"><div class="actions"><span id="modelCatalogStatus" role="status">${esc(modelCatalogStatus(meta.models.catalog))}</span>` +
    `<button type="button" class="btn small" data-action="refresh-models">重新读取模型</button></div>` +
    `<datalist id="opencodeModelList">${modelDatalist(meta.models.choices)}</datalist></div>` +
    `<label class="field">审查默认模型<input name="modelReview" list="opencodeModelList" placeholder="选择或输入 provider/model" value="${esc(settings.modelDefaults?.review || '')}"></label>` +
    `<label class="field">开发默认模型<input name="modelDev" list="opencodeModelList" placeholder="选择或输入 provider/model" value="${esc(settings.modelDefaults?.development || '')}"></label>` +
    `<div class="field wide"><label>模型预设 <small class="muted">创建任务时可直接选择；默认模型始终出现在选项中</small></label>` +
    `<div id="modelChoiceRows">${(settings.modelChoices || []).map(modelChoiceRow).join('')}</div>` +
    `<button type="button" class="btn small" data-action="add-model-choice">${icon('plus')} 添加预设</button></div>` +
    `<div class="notice wide">服务启动时自动读取 OpenCode 模型，创建任务时可直接选择。默认模型随环境设置保存；已有任务保持原模型。清单不代表认证或调用已成功。</div>` +
    `<div class="notice wide" style="margin:0">API Key 在本地执行工具或后端配置中管理，网页不存储密钥。</div></div></section>` +
    `<section class="panel settings-section" id="workspaceSettings"><div class="panel-head"><h2>工作区与输出</h2></div>` +
    `<div class="panel-body form-grid">` +
    `<label class="field wide">DevEco SDK 路径<input name="sdk" placeholder="例如 /Applications/DevEco-Studio.app/Contents/sdk" value="${esc(settings.sdk)}"></label>` +
    `<label class="field wide">DevEco Studio 路径<input name="studio" placeholder="例如 /Applications/DevEco-Studio.app；留空时从 SDK 路径识别" value="${esc(settings.studio || '')}"></label>` +
    `<label class="field">默认交付目录<input name="output" placeholder="填写绝对路径" value="${esc(settings.output)}"></label>` +
    `<label class="field">任务并发数<select name="concurrency">${concurrencyOptions}</select>` +
    `<small>后续由后端约束同工程任务串行执行。</small></label></div></section>` +
    `<div class="actions" style="justify-content:flex-end">` +
    `<button type="button" class="btn" data-action="reset-settings">恢复默认配置</button>` +
    `<button class="btn primary" type="submit">保存配置</button></div></form></div>`;
  $('#settingsForm').onsubmit = async (e) => {
    e.preventDefault();
    const button = e.target.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const value = Object.fromEntries(new FormData(e.target));
      value.modelDefaults = {
        review: (value.modelReview || '').trim(),
        development: (value.modelDev || '').trim(),
      };
      delete value.modelReview;
      delete value.modelDev;
      value.modelChoices = [...document.querySelectorAll('#modelChoiceRows .model-choice-row')]
        .map((row) => ({
          label: (row.querySelector('[data-choice-label]').value || '').trim(),
          id: (row.querySelector('[data-choice-id]').value || '').trim(),
        }))
        .filter((choice) => choice.id && choice.label);
      settings = await api('/api/settings', { method: 'PUT', body: value });
      await refreshMeta();
      toast('配置已保存到本地服务器');
    } catch (error) {
      toast(error.message);
    } finally {
      button.disabled = false;
    }
  };
}
function openCreate(featureId, initialMode = 'development') {
  if (backendError) {
    toast('本地服务不可用，请刷新任务后重试');
    return;
  }
  if (initialMode === 'development' && !features.some((f) => f.status === 'ready')) {
    toast(capabilityError || '暂无可开发的注册能力');
    return;
  }
  const dialog = $('#createDialog');
  const modelOptions = meta.models.choices
    .map(
      (m) =>
        `<option value="${esc(m.id)}" ${m.id === meta.models.defaults[initialMode] ? 'selected' : ''}>${esc(m.label)} · ${esc(m.id)}</option>`,
    )
    .join('');
  const featureOptions = features
    .filter((f) => f.status === 'ready' && (initialMode !== 'review' || f.reviewDocuments?.length))
    .map((f) => `<option value="${f.id}" ${featureId === f.id ? 'selected' : ''}>${esc(f.name)}</option>`)
    .join('');
  dialog.innerHTML =
    `<form id="createForm"><div class="dialog-head"><div><h2 id="dialogTitle">${initialMode === 'review' ? '新建文档审查' : '新建特性开发验证'}</h2>` +
    `<small class="muted">配置输入与目标，将任务保存到本地服务器。</small></div>` +
    `<button type="button" class="close" data-close="createDialog" aria-label="关闭">${icon('close')}</button></div>` +
    `<div class="dialog-body"><input type="hidden" name="mode" value="${initialMode}"><div class="form-grid">` +
    `<label class="field wide">执行模型<select name="model" id="taskModelSelect">${modelOptions}<option value="custom">自定义模型</option></select>` +
    `<input name="customModel" id="customModelInput" hidden placeholder="provider/model">` +
    `<small>模型选择随任务保存；各 AI 阶段使用此模型。认证由本机 OpenCode 管理。</small></label>` +
    `<label class="field wide">任务名称<input name="name" required maxlength="100" autocomplete="off" placeholder="例如：沉浸光感导航接入验证"></label>` +
    `<label class="field wide">所属特性<select name="feature" id="featureSelect">${featureOptions}</select></label>` +
    `<div class="field wide" id="sourceField"><label for="reviewSourceType">补充审查资料 <small class="muted">选填，与特性官网文档一并审查</small></label>` +
    `<select name="sourceType" id="reviewSourceType"><option value="none">不补充资料</option><option value="url">补充官网链接</option><option value="upload">上传文档</option><option value="path">本地文档或目录</option></select>` +
    `<input name="source" id="reviewSourceInput" hidden>` +
    `<input type="file" name="sourceFile" id="reviewSourceFile" accept=".md,.markdown,.txt,.html,.htm" hidden>` +
    `<small id="reviewSourceHint">默认审查该特性的全部已登记官网文档，补充资料不会替换它们。</small></div>` +
    `<div class="field wide" id="linkedValidationField"><label><input type="checkbox" name="withValidation" id="withValidation"> 同时运行验证</label>` +
    `<small id="linkedValidationHint">选择已就绪特性后，可同时创建关联运行验证任务。</small></div>` +
    `<label class="field wide" id="validationGoalField"><span>运行验证目标 <small class="muted">选填</small></span><textarea name="validationGoal" maxlength="3000" placeholder="描述需要在 Demo 或现有工程中验证的行为和预期效果…"></textarea></label>` +
    `<label class="field wide" id="scenarioSourceField">场景来源<select name="scenarioSource" id="scenarioSource"><option value="registered">选择已有场景</option><option value="custom">描述自定义场景</option></select></label>` +
    `<label class="field wide" id="customScenarioField" hidden>自定义场景描述<textarea name="customScenario" maxlength="3000" placeholder="例如：做一个倒计时 Demo，点击按钮启动闪控窗显示剩余时间，返回应用后可以停止，权限被拒绝时显示提示。"></textarea><small>描述操作步骤和预期效果，将基于所属特性生成独立 Demo 并验证；场景仅用于本次任务。</small></label>` +
    `<div class="field wide" id="sceneField"><div class="scenario-heading"><span>验证场景 <small>可多选</small></span>` +
    `<button type="button" class="link-btn" data-action="select-scenes">全选 / 清空</button></div>` +
    `<div class="scenario-box" id="scenarioBox"></div></div>` +
    `<div class="field wide" id="targetField"><label for="target">工程方式</label>` +
    `<select name="target" id="target"><option value="demo">生成独立 Demo</option><option value="existing">接入现有工程</option></select>` +
    `<input name="project" id="projectInput" placeholder="目标工程绝对路径，例如 /Users/name/MyProject" hidden></div>` +
    `<label class="field wide"><span>任务目标${initialMode === 'development' ? ' <small class="muted">选填</small>' : ''}</span><textarea name="goal" ${initialMode === 'review' ? 'required' : ''} maxlength="3000" placeholder="${initialMode === 'development' ? '选填：补充验证重点或验收要求；不填则按所选场景或自定义描述验证。' : '描述期望的效果、需要检查的内容或验收要求…'}"></textarea></label>` +
    `<label class="field wide" id="deviceField">验证环境<select name="device"><option>稍后选择设备</option><option>模拟器（待检测）</option>` +
    `<option>真机（待检测）</option><option>仅构建</option></select></label></div>` +
    `<div id="formError" class="error" role="alert"></div></div>` +
    `<div class="dialog-foot"><button type="button" class="btn" data-close="createDialog">取消</button>` +
    `<button type="submit" class="btn primary">保存任务 ${icon('arrow')}</button></div></form>`;
  const form = $('#createForm');
  const updateScenes = () => {
    const f = features.find((f) => f.id === $('#featureSelect').value);
    const available = f?.status === 'ready';
    $('#withValidation').disabled = !available;
    if (!available) $('#withValidation').checked = false;
    $('#linkedValidationHint').textContent = available
      ? '开始审查时自动提交关联验证，使用同一特性和模型；分别生成报告。并发数为 1 时排队执行，可在环境设置调整。'
      : '请先选择已就绪特性。';
    $('#scenarioBox').innerHTML = (f?.scenarios || [])
      .map(
        (s) =>
          `<label class="scenario-option"><input type="checkbox" name="scenarios" value="${esc(s.id)}"><span><small class="muted">${esc(s.id)}</small>　${esc(s.name)}</span></label>`,
      )
      .join('');
  };
  updateScenes();
  $('#featureSelect').onchange = updateScenes;
  const updateFields = () => {
    const review = form.elements.mode.value === 'review';
    $('#sourceField').hidden = !review;
    const sourceType = form.elements.sourceType.value;
    $('#reviewSourceInput').hidden = !review || !['url','path'].includes(sourceType);
    $('#reviewSourceFile').hidden = !review || sourceType !== 'upload';
    $('#reviewSourceInput').placeholder = sourceType === 'url' ? '华为开发者官网 HTTPS 文档链接' : '文档或目录的绝对路径';
    $('#reviewSourceHint').textContent = sourceType === 'upload' ? '支持 Markdown、TXT、HTML，单个文档不超过 ' + (meta.documentUpload?.sizeLabel || '1 MiB') + '；与特性官网文档一并审查。' :
      '默认审查该特性的全部已登记官网文档，补充资料不会替换它们。';
    const linked = review && $('#withValidation').checked;
    $('#customModelInput').hidden = form.elements.model.value !== 'custom';
    const custom = $('#scenarioSource').value === 'custom';
    for (const id of ['scenarioSourceField', 'targetField', 'deviceField']) $('#' + id).hidden = review && !linked;
    $('#sceneField').hidden = (review && !linked) || custom;
    $('#customScenarioField').hidden = (review && !linked) || !custom;
    if (custom) $('#target').value = 'demo';
    $('#target').disabled = custom;
    $('#linkedValidationField').hidden = !review;
    $('#validationGoalField').hidden = !linked;
    $('#projectInput').hidden = $('#target').value !== 'existing';
  };
  form.addEventListener('change', updateFields);
  updateFields();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form),
      mode = fd.get('mode'),
      scenes = fd.getAll('scenarios');
    const linked = mode === 'review' && fd.get('withValidation') === 'on';
    const custom = fd.get('scenarioSource') === 'custom';
    const sourceType = mode === 'review' ? fd.get('sourceType') : 'none';
    const source = String(fd.get('source') || '').trim();
    const sourceFile = $('#reviewSourceFile').files[0];
    const scenarioConfig = custom ? { scenarioSource: 'custom', customScenario: String(fd.get('customScenario') || '').trim() } : {};
    let error = '';
    if (!fd.get('name').trim()) error = '请填写任务名称。';
    else if (mode === 'review' && !features.some(f => f.id === fd.get('feature') && f.status === 'ready' && f.reviewDocuments?.length)) error = '请选择已配置审查文档的特性。';
    else if (mode === 'review' && !fd.get('goal').trim()) error = '请填写任务目标。';
    else if (sourceType === 'url' && !/^https:\/\/developer\.huawei\.com\//i.test(source)) error = '请填写华为开发者官网 HTTPS 文档链接。';
    else if (sourceType === 'path' && !absolutePath(source)) error = '请填写补充文档或目录的绝对路径。';
    else if (sourceType === 'upload' && !sourceFile) error = '请选择补充文档。';
    else if (sourceType === 'upload' && (sourceFile.size === 0 || sourceFile.size > (meta.documentUpload?.maxBytes || 1024 * 1024))) error = '补充文档不能为空，且不能超过 ' + (meta.documentUpload?.sizeLabel || '1 MiB') + '。';
    else if ((mode === 'development' || linked) && custom && !scenarioConfig.customScenario) error = '请描述需要验证的自定义场景。';
    else if ((mode === 'development' || linked) && !custom && !scenes.length) error = '请至少选择一个验证场景。';
    else if ((mode === 'development' || linked) && fd.get('target') === 'existing' && !absolutePath(fd.get('project')))
      error = '请填写目标工程的绝对路径。';
    if (error) {
      $('#formError').textContent = error;
      return;
    }
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const upload = sourceType === 'upload' ? await api('/api/uploads', {method:'POST',body:sourceFile,
        headers:{'X-File-Name':encodeURIComponent(sourceFile.name)}}) : null;
      const task = await api('/api/tasks', {
        method: 'POST',
        body: {
          name: fd.get('name').trim(),
          goal: fd.get('goal').trim(),
          mode,
          model: selectedModel(form),
          feature: fd.get('feature'),
          scenarios: mode === 'development' && !custom ? scenes : [],
          ...(mode === 'development' ? scenarioConfig : {}),
          target: custom ? 'demo' : fd.get('target'),
          project: fd.get('project'),
          ...(mode === 'review' ? { reviewScope: 'feature' } : {}),
          sourceType,
          ...(sourceType === 'url' || sourceType === 'path' ? {source} : {}),
          ...(upload ? {uploadId:upload.id} : {}),
          device: fd.get('device'),
          ...(linked ? { validation: {
            goal: fd.get('validationGoal').trim(), scenarios: custom ? [] : scenes, ...scenarioConfig,
            target: custom ? 'demo' : fd.get('target'), project: fd.get('project'), device: fd.get('device'),
          } } : {}),
        },
      });
      tasks.unshift({ ...task, date: displayDate(task.createdAt) });
      if (task.validationTaskId) await refreshTasks();
      dialog.close();
      location.hash = 'task/' + task.id;
      toast(task.validationTaskId ? '审查与运行验证任务已保存，开始审查时自动提交关联验证' : '任务已保存，可在详情页开始执行');
    } catch (error) {
      $('#formError').textContent = error.message;
    } finally {
      button.disabled = false;
    }
  };
  dialog.showModal();
}
function absolutePath(value) {
  return /^(\/|[a-zA-Z]:[\\/])/.test(value || '');
}
let mountedPage = null;
function route() {
  updateConnectionStatus();
  const hash = location.hash.slice(1) || 'review';
  const key = ['settings', 'toolchain', 'modelSettings', 'workspaceSettings'].includes(hash) ? 'settings' : hash;
  if (mountedPage !== key) {
    $('#app').replaceChildren();
    mountedPage = key;
  }
  document.querySelectorAll('nav a').forEach((a) => {
    const active =
      a.dataset.page ===
      (hash.startsWith('task/')
        ? tasks.find((t) => t.id === decodeURIComponent(hash.slice(5)))?.mode === 'review'
          ? 'review'
          : 'development'
        : hash);
    a.classList.toggle('active', active);
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  if (!hash.startsWith('task/')) logPanel.detach();
  if (hash.startsWith('task/')) {
    const id = decodeURIComponent(hash.slice(5));
    renderDetail(id);
    if (detailTab === 'logs') {
      logPanel.attach(id, stageLogFilter);
      void loadTaskLogs(id);
    } else logPanel.detach();
  } else if (hash === 'review' || hash === 'development') renderMode(hash);
  else if (hash === 'capabilities') renderCapabilities();
  else if (hash === 'reports') renderReports();
  else if (hash === 'settings' || ['toolchain', 'modelSettings', 'workspaceSettings'].includes(hash)) {
    renderSettings();
    if (hash !== 'settings') $('#' + hash).scrollIntoView();
  } else renderTasks();
  syncSelectionUI();
}
document.addEventListener('change', (e) => {
  const box = e.target.closest('input[data-select]');
  if (box) {
    box.checked ? selectedTasks.add(box.value) : selectedTasks.delete(box.value);
    syncSelectionUI();
    return;
  }
  const master = e.target.closest('input[data-select-all]');
  if (master) {
    master
      .closest('table')
      .querySelectorAll('input[data-select]')
      .forEach((i) => {
        i.checked = master.checked;
        master.checked ? selectedTasks.add(i.value) : selectedTasks.delete(i.value);
      });
    syncSelectionUI();
  }
});
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  if (b.dataset.close) {
    $('#' + b.dataset.close).close();
    return;
  }
  if (b.dataset.feature) {
    openCreate(b.dataset.feature);
    return;
  }
  if (b.dataset.logTask) {
    void loadTaskLogs(b.dataset.logTask);
    return;
  }
  if (b.dataset.tab) {
    detailTab = b.dataset.tab;
    route();
    return;
  }
  b.dataset.busy = 'true';
  try {
    if (b.dataset.copyOutput) {
      const task = tasks.find((t) => t.id === b.dataset.copyOutput),
        full = task?.delivery || settings.output;
      if (!full) throw new Error('尚未生成输出目录');
      try {
        await navigator.clipboard.writeText(full);
        toast('完整路径已复制');
      } catch {
        const input = document.createElement('textarea');
        input.value = full;
        input.setAttribute('readonly', '');
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.append(input);
        input.select();
        const copied = document.execCommand('copy');
        input.remove();
        if (!copied) throw new Error('复制失败，请展开完整路径后手动复制');
        toast('完整路径已复制');
      }
      return;
    }
    if (b.dataset.delete) {
      const task = tasks.find((t) => t.id === b.dataset.delete);
      if (!task) return;
      const confirmed = await confirmDialog({
        title: '删除任务',
        message:
          '将删除任务记录及其运行日志，保留已交付的报告和业务工程。请确认删除：<strong>' + esc(task.name) + '</strong>',
        confirmText: '删除任务',
      });
      if (!confirmed) return;
      b.disabled = true;
      await api('/api/tasks/' + encodeURIComponent(task.id), { method: 'DELETE' });
      selectedTasks.delete(task.id);
      await refreshTasks();
      if (location.hash === '#task/' + task.id) location.hash = task.mode;
      else route();
      toast('任务已删除');
      return;
    }
    if (b.dataset.batch) {
      const kind = b.dataset.batch,
        ids = [...selectedTasks];
      if (!ids.length) return;
      if (kind === 'delete') {
        const confirmed = await confirmDialog({
          title: '批量删除任务',
          message:
            `将删除 <strong>${ids.length}</strong> 个任务及其运行记录；已交付的报告目录不受影响，` +
            '不再被任何任务引用的上传文档会一并删除。此操作不可撤销。',
          confirmText: '删除任务',
        });
        if (!confirmed) return;
      }
      const data = await api('/api/tasks/batch-' + kind, { method: 'POST', body: { ids } });
      selectedTasks.clear();
      await refreshTasks();
      route();
      const failed = data.results.filter((r) => !r.ok),
        done = data.results.length - failed.length;
      toast(
        failed.length
          ? `${done} 个任务已处理，${failed.length} 个失败：${failed[0].error}`
          : kind === 'cancel'
            ? '已批量取消所选任务'
            : '已批量删除所选任务',
      );
      return;
    }
    if (b.dataset.cancel) {
      b.disabled = true;
      const result = await api('/api/tasks/' + encodeURIComponent(b.dataset.cancel) + '/cancel', { method: 'POST' });
      await refreshTasks();
      route();
      toast(result.status === 'cancelling' ? '正在终止任务，等待进程退出' : '任务已取消');
      return;
    }
    if (b.dataset.probe) {
      await api('/api/tasks/' + encodeURIComponent(b.dataset.probe) + '/probe-model', { method: 'POST' });
      toast('模型连通性检查通过');
      return;
    }
    if (b.dataset.prepareVerification) {
      await openVerificationPreparation(b.dataset.prepareVerification, async result => { await refreshTasks(); route(); toast(result?.abandonedSigning ? '已放弃签名准备并释放工程占用' : '验证设置已保存，可继续当前任务'); });
      return;
    }
    if (b.dataset.check) {
      showChecks(await api('/api/tasks/' + encodeURIComponent(b.dataset.check) + '/preflight'));
      return;
    }
    if (b.dataset.pause) {
      b.disabled = true;
      const result = await api('/api/tasks/' + encodeURIComponent(b.dataset.pause) + '/pause', { method: 'POST' });
      await refreshTasks();
      route();
      toast(result.status === 'paused' ? '任务已暂停' : '将在当前阶段完成后暂停');
      return;
    }
    if (b.dataset.restart) {
      const confirmed = await confirmDialog({
        title: '使用当前版本重新执行',
        message: '将使用当前能力工程重新开始全部阶段，生成新的运行与交付目录；保留已有交付及工程改动。',
        confirmText: '重新执行',
      });
      if (!confirmed) return;
      b.disabled = true;
      const result = await api('/api/tasks/' + encodeURIComponent(b.dataset.restart) + '/run', {
        method: 'POST',
        body: { restart: true },
      });
      await refreshTasks();
      route();
      toast(result.validationStartWarning || '已使用当前版本重新执行');
      return;
    }
    if (b.dataset.run) {
      b.disabled = true;
      const reply = $('#taskReply')?.value || '';
      const check = await api('/api/tasks/' + encodeURIComponent(b.dataset.run) + '/preflight');
      if (!check.ok) {
        showChecks(check);
        b.disabled = false;
        return;
      }
      const result = await api('/api/tasks/' + encodeURIComponent(b.dataset.run) + '/run', { method: 'POST', body: { reply } });
      await refreshTasks();
      route();
      toast(result.validationStartWarning || (result.validationTaskId ? '已提交审查和关联运行验证，请查看各任务状态' : '已提交 OpenCode 执行'));
      return;
    }
    if (b.dataset.previewTask) {
      const response = await fetch(`/api/tasks/${b.dataset.previewTask}/artifacts/${b.dataset.artifact}?preview=1`);
      if (!response.ok) throw new Error('报告加载失败');
      const text = await response.text();
      const artifact = tasks
        .find((t) => t.id === b.dataset.previewTask)
        ?.artifacts.find((a) => a.id === b.dataset.artifact);
      const imageEndpoint = `/api/tasks/${encodeURIComponent(b.dataset.previewTask)}/artifacts/${encodeURIComponent(b.dataset.artifact)}/image`;
      const body = artifact?.format === 'md' ? markdown(text, {
        headingPrefix: 'report',
        resolveAssetUrl: (reference) => imageEndpoint + '?path=' + encodeURIComponent(reference),
      }) : jsonView(text);
      $('#reportDialog').innerHTML =
        `<div class="dialog-head"><h2 id="reportTitle">交付报告</h2>` +
        `<button class="close" data-close="reportDialog" aria-label="关闭">${icon('close')}</button></div>` +
        `<div class="report-sheet ${artifact?.format === 'md' ? 'markdown-body' : ''}" style="overflow-wrap:anywhere">${body}</div>`;
      $('#reportDialog').showModal();
      enhanceMarkdown($('#reportDialog .report-sheet'));
      return;
    }
    if (b.dataset.config) {
      const task = await api('/api/tasks/' + encodeURIComponent(b.dataset.config));
      download(task.id + '-config.json', JSON.stringify(task, null, 2), 'application/json');
      return;
    }
    switch (b.dataset.action) {
      case 'create-review':
        openCreate(undefined, 'review');
        break;
      case 'create-development':
        openCreate();
        break;
      case 'skill-editor':
        await openSkillEditor({ onApplied: async () => { await refreshCapabilities(); route(); } });
        break;
      case 'onboard-history':
      case 'onboard-feature':
        await openCapabilityOnboarding({ models: meta.models, historyOnly: b.dataset.action === 'onboard-history', onApplied: async () => { await refreshCapabilities(); route(); } });
        break;
      case 'refresh-capabilities':
        await refreshCapabilities();
        route();
        toast(capabilityError || '已重新读取能力注册表');
        break;
      case 'retry-connection':
        try {
          await Promise.all([refreshMeta(), refreshTasks(), api('/api/settings').then(value => (settings = value))]);
          backendError = '';
          toast('本地服务已连接');
        } catch (error) {
          backendError = error.message;
        }
        route();
        break;
      case 'export': {
        const data = await api('/api/tasks');
        download('feature-tasks.json', JSON.stringify(data, null, 2), 'application/json');
        break;
      }
      case 'clear-selection':
        selectedTasks.clear();
        document.querySelectorAll('input[data-select]').forEach((box) => (box.checked = false));
        syncSelectionUI();
        break;
      case 'follow-logs':
        logPanel.toggleFollow();
        break;
      case 'reset-filter':
        filter = { query: '', status: '', mode: '' };
        renderTasks();
        for (const id of ['search', 'statusFilter', 'modeFilter']) $('#' + id).value = '';
        break;
      case 'select-scenes': {
        const boxes = [...document.querySelectorAll('#scenarioBox input')],
          all = boxes.every((b) => b.checked);
        boxes.forEach((b) => (b.checked = !all));
        break;
      }
      case 'versions': {
        const data = await api('/api/capabilities/versions');
        const rows = data.versions.length
          ? data.versions
              .map(
                (v) =>
                  `<div class="meta-row"><strong>${esc(v.engineHash.slice(0, 12))} · ${esc(displayDate(v.createdAt))}</strong>` +
                  `<p>${esc(v.features.map((f) => f.id + ' ' + (f.packageVersion || '未声明')).join('；'))}</p></div>`,
              )
              .join('')
          : '暂无版本记录，任务首次执行时自动登记。';
        $('#reportDialog').innerHTML =
          `<div class="dialog-head"><h2 id="reportTitle">能力执行版本记录</h2>` +
          `<button class="close" data-close="reportDialog" aria-label="关闭">${icon('close')}</button></div>` +
          `<div class="panel-body">${rows}</div>`;
        $('#reportDialog').showModal();
        break;
      }
      case 'add-model-choice': {
        const rows = $('#modelChoiceRows');
        if (rows.querySelectorAll('.model-choice-row').length >= 8) {
          toast('模型预设最多 8 个');
          return;
        }
        rows.insertAdjacentHTML('beforeend', modelChoiceRow());
        rows.lastElementChild.querySelector('[data-choice-label]').focus();
        return;
      }
      case 'remove-model-choice':
        b.closest('.model-choice-row')?.remove();
        return;
      case 'refresh-models': {
        meta.models = await api('/api/models/refresh', { method: 'POST', body: {} });
        $('#opencodeModelList').innerHTML = modelDatalist(meta.models.choices);
        $('#modelCatalogStatus').textContent = modelCatalogStatus(meta.models.catalog);
        toast(meta.models.catalog.status === 'ready' ? '模型清单已更新' : modelCatalogStatus(meta.models.catalog));
        break;
      }
      case 'detect':
        showChecks(await api('/api/preflight'));
        break;
      case 'reset-settings':
        settings = await api('/api/settings', { method: 'PUT', body: meta.settingsDefaults });
        renderSettings();
        $('#settingsForm').reset();
        toast('配置已恢复默认');
        break;
    }
  } catch (error) {
    toast(error.message);
  } finally {
    b.disabled = false;
    delete b.dataset.busy;
  }
});
// 所有弹窗统一：点击遮罩空白处时触发弹窗自身的关闭按钮（无按钮则直接关闭），
// 这样 Skill 编辑器等带未保存确认的弹窗仍会先询问。
document.addEventListener('click', (e) => {
  const dialog = e.target;
  if (!(dialog instanceof HTMLDialogElement) || !dialog.open) return;
  const closer = dialog.querySelector('.close, [data-skill="close"], [data-prompt-cancel]');
  if (closer) closer.click();
  else dialog.close();
});
window.addEventListener('hashchange', () => {
  detailTab = 'logs';
  stageLogFilter = '';
  selectedTasks.clear();
  route();
});
route();

let polling = false;
setInterval(async () => {
  if (polling || document.hidden) return;
  const hash = location.hash;
  const page = hash.slice(1) || 'review';
  if (!['tasks', 'review', 'development', 'reports'].includes(page) && !page.startsWith('task/')) return;
  polling = true;
  try {
    await refreshTasks();
    backendError = '';
    if (location.hash === hash) route();
  } catch (error) {
    backendError = error.message;
    if (location.hash === hash) updateConnectionStatus();
  } finally {
    polling = false;
  }
}, 2000);
document.addEventListener('change', (e) => {
  if (e.target.id === 'stageLogFilter') {
    stageLogFilter = e.target.value;
    logPanel.setFilter(stageLogFilter);
  }
});
