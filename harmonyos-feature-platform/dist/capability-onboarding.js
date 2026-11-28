import { api } from './api.js';
import { esc, icon } from './ui.js';

const base = '/api/capabilities/onboarding';
const stages = [['crawl', '自动探索与筛选'], ['scope', '确认文档范围'], ['model', '摘要与结构检查'], ['analyze', '按缺口补读'], ['merge', '生成能力包'], ['validate', '差异与校验'], ['apply', '确认应用']];
const statuses = { pending: '准备中', running: '执行中', queued: '等待执行名额', cancelling: '正在暂停', abandoning: '正在取消', abandoned: '已取消', scope_review: '待确认范围', awaiting_apply: '待确认应用', waiting: '需要补充信息', failed: '接入失败', interrupted: '已中断，可继续', cancelled: '已暂停，可继续', done: '已接入', unreadable: '记录不可读取' };
const roles = { guide: '开发指南', practice: '实践文档', ux: 'UX 设计', api: 'API 参考' };
const docStatus = { read: '已读取', pending: '未读取', failed: '读取失败' };
const working = job => ['pending', 'running', 'queued', 'cancelling', 'abandoning'].includes(job?.status);
const stopLabels = { converged: '模型已收敛', exhausted: '当前链接已探索完毕', uncertain: '仍有待判断项', budget: '已到本次读取上限', depth: '已到深度上限', rounds: '已到探索轮数上限', time: '已到探索时限', model_error: '规划需要重试', filter_error: '筛选需要重试', single: '单篇读取已完成' };
const filterLabels = { core: '核心文档', dependency: '特性专属依赖', generic: '排除 · 通用参考', unrelated: '建议排除 · 无关特性', navigation: '排除 · 导航入口', uncertain: '待判断' };
function documentScope(docs, editable, job) {
  const pending = d => d.included !== false && (d.status !== 'read' || !d.filter || ['uncertain', 'generic', 'unrelated', 'navigation'].includes(d.filter.category));
  const groups = [
    { name: '建议纳入', hint: '特性特有或强相关的实质内容及专属前置条件', docs: docs.filter(d => d.included !== false && !pending(d)), kind: 'include', open: true },
    { name: '需要关注', hint: '真正待判断的内容及尚未完成筛选、读取的候选', docs: docs.filter(pending), kind: 'attention', open: true },
    { name: '已排除', hint: '保留来源与排除理由，可展开恢复纳入', docs: docs.filter(d => d.included === false), kind: 'exclude', open: false },
  ];
  return `<section class="onboarding-scope-card" aria-label="文档范围">` +
    `<div class="onboarding-scope-heading"><div><small>DOCUMENT SCOPE</small><h3>${editable ? job.filterWarning ? '先完成自动筛选' : '确认本次接入范围' : '本次文档范围'}</h3><p>默认仅纳入特有或强相关实质文档，导航与通用参考保留来源供查看。</p></div><span class="onboarding-scope-total">${docs.length} 篇已发现</span></div>` +
    (job.filterWarning ? `<p class="notice" role="alert">${esc(job.filterWarning)}</p>` : '') +
    `<div class="onboarding-scope-stats">${groups.map(g => `<div class="${g.kind}"><strong>${g.docs.length}</strong><span>${g.name}</span></div>`).join('')}</div>` +
    groups.filter(g => g.docs.length).map(g => `<details class="onboarding-doc-group ${g.kind}" ${g.open ? 'open' : ''}><summary>${g.name}<span>${g.docs.length} 篇</span></summary><p class="muted">${g.hint}</p><div class="onboarding-doc-cards">` +
      g.docs.map(doc => `<article class="onboarding-doc-card" data-doc-url="${esc(doc.url)}">` +
        `<div class="onboarding-doc-title"><label><input type="checkbox" data-doc-include aria-label="纳入 ${esc(doc.title)}" ${doc.included !== false ? 'checked' : ''} ${editable ? '' : 'disabled'}><span class="sr-only">纳入</span></label><a href="${esc(doc.url)}" target="_blank" rel="noreferrer">${esc(doc.title)}</a><span class="onboarding-doc-badge">${esc(docStatus[doc.status] || '已读取')}</span></div>` +
        `<p class="onboarding-doc-meta">${doc.origin === 'input' ? '用户提供' : '跳链发现'} · ${esc(filterLabels[(doc.filter || doc.discovery)?.category] || '尚待判断')}${doc.manualSelection ? ' · 已人工调整' : ''}</p>` +
        (doc.filter || doc.discovery ? `<p class="onboarding-doc-rationale">${esc((doc.filter || doc.discovery).reason)}${!doc.filter && doc.discovery ? '（基于链接上下文，未读取正文）' : ''}</p>` : '') +
        (doc.origin === 'input' && doc.included === false && ['generic', 'unrelated', 'navigation'].includes((doc.filter || doc.discovery)?.category) ? '<p class="notice">此链接已用于启动探索，按内容筛选后不纳入范围；相关子链接仍可继续发现。</p>' : '') +
        (doc.error ? `<p class="skill-error">${esc(doc.error)}</p>` : '') +
        (doc.warnings?.length ? `<p class="muted">${doc.warnings.map(esc).join('；')}</p>` : '') +
        `<details class="onboarding-doc-settings"><summary>${editable ? '调整类别、范围与读取' : '来源与范围详情'}</summary><p class="muted">${esc(doc.url)}${doc.parent ? '<br>来自：' + esc(doc.parent) : ''}</p><div class="onboarding-doc-fields"><label>文档类别<select data-doc-role aria-label="文档类别" ${editable ? '' : 'disabled'}>${Object.entries(roles).map(([id, label]) => `<option value="${id}" ${doc.role === id ? 'selected' : ''}>${label}</option>`).join('')}</select></label><label>排除原因<input data-doc-reason aria-label="排除原因" maxlength="1000" value="${esc(doc.reason || '')}" ${editable ? '' : 'disabled'}></label></div>` +
        (editable ? `<button type="button" class="btn small" data-doc-retry="${esc(doc.url)}">${doc.status === 'read' ? '重新读取' : '重试此篇'}</button>` : '') + '</details></article>').join('') + '</div></details>').join('') +
    (editable ? '<p class="muted">纳入项须读取成功；所有纳入项将登记为后续审查文档。取消勾选即可排除，原因自动记录，可展开详情修改；已排除项可恢复纳入。</p><details><summary>批量处理未读取项</summary><button type="button" class="btn small" data-onboard-exclude-unread>排除本次未读取及失败项</button></details>' : '') + '</section>';
}
function explorationProgress(job, docs) {
  const run = job.exploration, active = working(job) && ['crawl', 'filter', 'explore'].includes(job.stage), stopped = !active && run.stop;
  return `<section class="onboarding-exploration" aria-label="自动探索进度"><div class="onboarding-exploration-head"><span class="onboarding-exploration-mark" aria-hidden="true">${icon('document')}</span><div><small>自动探索相关文档</small><h3>${esc(job.status === 'abandoned' ? '本次探索已取消' : stopped ? stopLabels[run.stop] || '本次探索已结束' : !active ? job.status === 'abandoned' ? '本次探索已取消' : '探索已暂停，进度已保存' : job.stage === 'filter' ? '正在筛选已读文档' : job.stage === 'explore' ? '正在选择下一批文档' : '正在读取相关文档')}</h3></div><span class="onboarding-scope-total">${run.rounds || 0} 轮探索</span></div>` +
    `<div class="onboarding-exploration-metrics"><span><strong>${docs.filter(d => d.status === 'read').length}</strong>已读取</span><span><strong>${docs.filter(d => d.included !== false && d.status === 'read').length}</strong>保留文档</span><span><strong>${run.fetched || 0} / ${job.limits?.pageBudget || 60}</strong>本次读取</span></div>` +
    `<p>${esc(stopped ? run.reason : run.goal || '根据特性内容逐轮选择相关文档')}</p>` +
    (stopped && run.stop === 'depth' ? '<p class="muted">如需继续，可在下方“补充文档与继续探索”的高级设置中调整深度。</p>' : '') +
    (run.gaps?.length ? `<div class="onboarding-exploration-gaps"><strong>仍需补齐</strong><ul>${run.gaps.map(g => `<li>${esc(g)}</li>`).join('')}</ul></div>` : '') +
    (stopped ? '<small class="muted">未读取候选和失败项均已保留。探索收敛不代表文档已完整覆盖，请确认最终范围。</small>' : '') + '</section>';
}
export function onboardingProgress(job) {
  if (!job) return '<p class="muted">批量提供同一特性的文档链接，发现跳链后先确认范围，再生成能力包。</p>';
  const stageId = ['filter', 'explore'].includes(job.stage) ? 'crawl' : job.stage === 'generate' ? 'merge' : job.stage;
  const index = stages.findIndex(([id]) => id === stageId), docs = job.documents || job.pages || [];
  const editable = job.status === 'scope_review';
  return `<p role="status"><strong>${esc(job.status === 'scope_review' && job.filterWarning ? '筛选未完成' : statuses[job.status] || job.status)}</strong> · ${esc(job.featureName || job.urls?.[0] || job.id)}</p>` +
    `<ol class="onboarding-stages">${stages.map(([id, label], i) => `<li class="${job.status === 'done' || i < index ? 'complete' : i === index ? 'current' : ''}" ${id === stageId ? 'aria-current="step"' : ''}>${label}</li>`).join('')}</ol>` +
    (job.featureId ? `<p class="muted">能力包 ID：${esc(job.featureId)}</p>` : '') +
    (job.error ? `<p class="skill-error">${esc(job.error)}</p>` : '') +
    (job.status === 'abandoned' ? '<div class="notice">本次接入已取消，后台不再继续探索、筛选或生成。记录与快照保留供查看，可点击“删除记录”清理；如需接入，请新建任务。</div>' : '') +
    (job.question ? `<p class="notice">${esc(job.question)}</p>` : '') +
    (job.exploration ? explorationProgress(job, docs) : job.boundary ? `<p class="notice">${esc(job.boundary)}</p>` : '') +
    (job.status === 'done' ? `<div class="notice">已接入 ${esc(job.featureName)} · ${esc(job.featureId)} · ${esc(job.packageVersion || '1.0.0')} · ${job.scenarioCount || 0} 个场景。能力包契约已通过校验；构建和设备效果仍需创建验证任务确认。</div>` : '') +
    (job.summary ? `<p>${esc(job.summary)}</p>` : '') +
    (job.coverage ? `<p>文档 ${job.coverage.total} 篇 · 纳入 ${job.coverage.included} · 排除 ${job.coverage.excluded} · 已读取 ${job.coverage.read} · 失败 ${job.coverage.failed} · 未读取 ${job.coverage.pending}</p>` : '') +
    (job.recovery && working(job) ? `<p class="notice" role="status">正在自动恢复 · 第 ${esc(job.recovery.attempt)}/${esc(job.recovery.maxAttempts)} 次 · ${job.recovery.reason === 'output_limit' ? '精简本次输出' : '修复工具调用'}</p>` : '') +
    (job.generation ? `<section class="onboarding-modeling" aria-label="能力包生成进度"><strong>${job.generation.mode === 'parts' ? '分件生成能力包' : '生成能力包'}</strong><p>已完成 ${job.generation.completedUnits} 个生成单元${job.generation.recoveries ? ` · 已自动拆分恢复 ${job.generation.recoveries} 次` : ''}</p>${job.generation.currentUnit ? `<p class="muted" role="status">${esc(job.generation.currentUnit)}</p>` : ''}<p class="muted">共享统一提纲、场景标识和来源映射，组装后统一校验。</p></section>` : '') +
    (job.modeling ? `<div class="onboarding-modeling"><strong>摘要复用与定向补读</strong><p>复用 ${job.modeling.reusedDocuments} 篇摘要 · 补读 ${job.modeling.readParts} 个分片 · ${job.modeling.rounds}/${job.modeling.limits.maxRounds} 轮 · ${Math.ceil(job.modeling.readCharacters / 1000)}/${Math.ceil(job.modeling.limits.maxCharacters / 1000)} 千字符</p>${job.modeling.limitedSummaries ? `<p class="muted">${job.modeling.limitedSummaries} 篇资料的历史摘要覆盖有限，按具体缺口补充依据。</p>` : ''}${job.modeling.gaps?.length ? `<ul>${job.modeling.gaps.map(g => `<li><strong>${esc(g.field)}</strong>：${esc(g.missing)}</li>`).join('')}</ul>` : '<p class="muted">结构信息已就绪后，继续生成并校验能力包。</p>'}</div>` : job.batches?.length ? `<p>分析批次：${job.batches.filter(b => b.status === 'done').length}/${job.batches.length} 完成；覆盖记录表示分片已处理，不代表技术事实已验证。</p>` : '') +
    documentScope(docs, editable, job) +
    (job.changes?.length ? `<details><summary>能力包差异（${job.changes.length}）</summary>${job.changes.map(file => `<details><summary>${esc(file.kind)} ${esc(file.path)}</summary><h4>应用前</h4><pre>${esc(file.before || '')}</pre><h4>应用后</h4><pre>${esc(file.after || '')}</pre></details>`).join('')}</details>` : '') +
    (job.validation?.warnings?.length ? `<p class="muted">${job.validation.warnings.map(esc).join('<br>')}</p>` : '');
}

export async function openCapabilityOnboarding({ models, onApplied = async () => {}, historyOnly = false }) {
  const dialog = document.createElement('dialog'); dialog.className = 'onboarding-dialog';
  dialog.innerHTML = `<div class="dialog-head"><div><h2>${historyOnly ? '接入记录' : '自动接入新特性'}</h2><small>${historyOnly ? '查看接入进度、确认文档范围与能力包差异' : '模型逐轮发现相关资料，确认范围后生成能力包'}</small></div><div class="onboarding-head-actions"><button type="button" class="btn small" data-onboard-cancel hidden>暂停接入</button><button type="button" class="btn small danger" data-onboard-abandon hidden>取消接入</button><button type="button" class="btn small danger" data-onboard-delete hidden>删除记录</button><button type="button" class="close" data-onboard-close aria-label="关闭">${icon('close')}</button></div></div>` +
    `<div class="panel-body">` + (historyOnly ? '' : `<section data-onboard-create><form data-onboard-form class="form-grid">` +
    `<label class="field wide">接入目标<select name="targetFeatureId"><option value="">新建能力包</option></select></label>` +
    `<label class="field wide">能力包名称<input name="featureName" required maxlength="100" placeholder="例如：桌面卡片交互"><small data-onboard-name-hint>英文 ID 会根据文档自动生成，应用前可查看。</small></label>` +
    `<label class="field wide" data-onboard-existing-id hidden>能力包 ID<input name="featureId" readonly></label>` +
    `<div class="wide onboarding-discovery-intro"><span aria-hidden="true">${icon('document')}</span><div><strong>自动探索相关文档</strong><p>从提供的链接出发，逐轮发现相关资料，自动跳过无关特性与泛用导航。</p></div></div>` +
    `<label class="field wide">官网文档链接<textarea name="urls" required rows="5" placeholder="批量粘贴同一特性的华为官网文档链接，每行一个；所有输入都支持继续发现跳链"></textarea></label>` +
    `<label class="field wide">接入范围说明（选填）<textarea name="scope" maxlength="3000" rows="2" placeholder="说明希望覆盖和排除的功能、设备或版本；帮助模型判断相关性"></textarea></label>` +
    `<label class="field wide">执行模型<select name="model">${(models?.choices || []).map(choice => `<option value="${esc(choice.id)}" ${choice.id === models.defaults?.development ? 'selected' : ''}>${esc(choice.label)} · ${esc(choice.id)}</option>`).join('')}<option value="custom">自定义模型</option></select><input name="customModel" hidden placeholder="provider/model"></label>` +
    `<details class="onboarding-advanced wide"><summary><span>高级设置</span><small>按需调整抓取规模</small></summary><p>模型每轮最多选择 10 篇，可提前停止。默认单次探索最多读取 60 篇、深度 3 层；另设轮数与时限保护，达到边界后可继续。</p><div class="onboarding-limit-fields"><label class="field">单次探索读取上限<input name="pageBudget" type="number" min="1" max="500" value="60" required><small>篇文档 · 可设置 1–500</small></label><label class="field">链接发现深度<input name="maxDepth" type="number" min="1" max="20" value="3" required><small>层关联 · 可设置 1–20</small></label></div></details>` +
    `<div class="wide onboarding-create-footer"><p>模型选择下一批资料，你确认最终接入范围。关闭弹窗后任务会继续。</p><button type="submit" class="btn primary">开始自动探索</button></div></form></section>`) +
    `<p class="skill-error" data-onboard-error role="alert"></p>` +
    (historyOnly ? `<nav data-onboard-records class="onboarding-records" aria-label="接入记录"></nav>` : '') +
    `<div data-onboard-workspace hidden><section data-onboard-progress aria-live="polite"></section>` +
    `<section data-onboard-scope hidden><details class="onboarding-scope-tools"><summary>补充文档与继续探索</summary><label class="field">补充官网链接<textarea data-onboard-urls rows="3" placeholder="每行一个，保留同一个接入记录和能力包"></textarea></label>` +
    `<details class="onboarding-advanced"><summary><span>高级设置</span><small>沿用当前抓取限制</small></summary><div class="onboarding-limit-fields"><label class="field">单次探索读取上限<input data-onboard-budget type="number" min="1" max="500" value="60"><small>篇文档 · 可设置 1–500</small></label><label class="field">链接发现深度<input data-onboard-depth type="number" min="1" max="20" value="3"><small>层关联 · 可设置 1–20</small></label></div></details>` +
    `<div class="actions"><button type="button" class="btn" data-onboard-discover>继续探索 / 重试失败文档</button></div></details><div class="actions onboarding-confirm-actions"><span class="muted" data-onboard-confirm-hint>核对建议范围后，开始生成能力包</span><div class="actions"><button type="button" class="btn" data-onboard-continue hidden>继续探索</button><button type="button" class="btn primary" data-onboard-confirm>确认范围并生成</button></div></div></section>` +
    `<div class="notice onboarding-delete-confirm" data-onboard-delete-confirm hidden><strong>删除这条已取消的接入记录？</strong><p>同时清理本次抓取快照、日志和未应用草稿，删除后无法恢复。</p><div class="actions"><button type="button" class="btn" data-onboard-delete-back>保留记录</button><button type="button" class="btn danger" data-onboard-delete-submit>确认删除</button></div></div>` +
    `<p class="skill-error onboarding-action-error" data-onboard-action-error role="alert" tabindex="-1" hidden></p>` +
    `<label class="field" data-onboard-reply-field hidden>补充说明<textarea data-onboard-reply maxlength="6000" rows="3" placeholder="回答问题或补充范围；重试会复用有效检查点"></textarea></label>` +
    `<div class="actions"><button type="button" class="btn primary" data-onboard-supplement hidden>继续补读</button><button type="button" class="btn" data-onboard-retry hidden>继续 / 重试当前阶段</button><button type="button" class="btn" data-onboard-rescope hidden>重新确认范围</button><button type="button" class="btn primary" data-onboard-apply hidden>确认差异并应用</button></div>` +
    `<details open><summary>执行日志</summary><pre class="onboarding-log" data-onboard-log aria-label="接入执行日志"></pre></details></div></div>`;
  document.body.append(dialog);
  const $ = selector => dialog.querySelector(selector);
  let selected = '', current = null, timer, busy = false, sequence = 0;
  let featureChoices = [], newFeatureName = '', previousTarget = '';
  const announced = new Set();
  const showError = error => {
    const message = error?.message || '';
    $('[data-onboard-error]').textContent = message;
    const local = $('[data-onboard-action-error]'); local.textContent = message; local.hidden = !message || !current;
    if (message && current) { local.scrollIntoView?.({ block:'nearest' }); local.focus({ preventScroll:true }); }
  };
  function render(job) {
    const resetScroll = current?.id !== job?.id || (['scope_review', 'awaiting_apply', 'done'].includes(job?.status) && current?.status !== job?.status) || (job?.scopeConfirmed && !current?.scopeConfirmed);
    current = job;
    $('[data-onboard-workspace]').hidden = !job;
    if ($('[data-onboard-create]')) $('[data-onboard-create]').hidden = Boolean(job);
    $('[data-onboard-progress]').innerHTML = onboardingProgress(job);
    const log = $('[data-onboard-log]'), following = log.scrollHeight - log.scrollTop - log.clientHeight < 50;
    log.textContent = (job?.logs || []).map(item => `${new Date(item.at).toLocaleTimeString('zh-CN')} ${item.message}`).join('\n');
    if (following) log.scrollTop = log.scrollHeight;
    const retry = ['failed', 'waiting', 'cancelled', 'interrupted'].includes(job?.status);
    const budget = job?.status === 'waiting' && job?.modeling?.budgetBlocked;
    $('[data-onboard-supplement]').hidden = !budget;
    $('[data-onboard-reply-field]').hidden = !retry || budget; $('[data-onboard-retry]').hidden = !retry || budget;
    $('[data-onboard-scope]').hidden = job?.status !== 'scope_review';
    $('[data-onboard-continue]').hidden = job?.status !== 'scope_review' || !['budget', 'rounds', 'time', 'model_error', 'filter_error'].includes(job?.exploration?.stop);
    $('[data-onboard-cancel]').hidden = !['pending', 'running', 'queued'].includes(job?.status) || job.stage === 'apply';
    $('[data-onboard-delete]').hidden = job?.status !== 'abandoned';
    $('[data-onboard-delete-confirm]').hidden = true;
    $('[data-onboard-abandon]').hidden = !job || ['done', 'unreadable', 'abandoned', 'abandoning'].includes(job.status) || (working(job) && job.stage === 'apply');
    $('[data-onboard-rescope]').hidden = !['awaiting_apply', 'failed', 'waiting', 'cancelled', 'interrupted'].includes(job?.status);
    $('[data-onboard-apply]').hidden = job?.status !== 'awaiting_apply';
    if (job?.limits) { $('[data-onboard-budget]').value = job.limits.pageBudget; $('[data-onboard-depth]').value = job.limits.maxDepth; }
    for (const button of dialog.querySelectorAll('button:not([data-onboard-close])')) button.disabled = busy;
    syncActions();
    if (resetScroll) dialog.scrollTop = 0;
  }
  function selectedUnread(documents = selections()) {
    const stored = current?.documents || current?.pages || [];
    return documents.filter(d => d.included && stored.find(item => item.url === d.url)?.status !== 'read');
  }
  function unreadMessage(documents) {
    const stored = current?.documents || current?.pages || [];
    const titles = documents.slice(0, 5).map(d => stored.find(item => item.url === d.url)?.title || d.url);
    return `选中的 ${documents.length} 篇文档尚未成功读取：${titles.join('、')}${documents.length > 5 ? '等' : ''}。请重试读取或取消勾选后再确认；超出发现深度时可在高级设置中调整。`;
  }
  function syncActions() {
    const incomplete = Boolean(current?.filterWarning || ['filter_error', 'model_error'].includes(current?.exploration?.stop));
    const selected = selections(), unread = selectedUnread(selected);
    const button = $('[data-onboard-confirm]');
    button.disabled = busy || incomplete;
    button.textContent = busy ? '正在处理…' : '确认范围并生成';
    button.setAttribute('aria-busy', String(busy));
    $('[data-onboard-confirm-hint]').textContent = incomplete ? '自动筛选尚未完成，请先继续筛选' : unread.length ? `仍选中 ${unread.length} 篇未读取或读取失败的文档，请读取或取消勾选` : selected.some(d => d.included) ? '核对建议范围后，开始生成能力包' : '请至少选择一篇已读取文档';
    $('[data-onboard-continue]').textContent = incomplete ? '继续筛选' : '继续探索';
  }
  function schedule() {
    clearTimeout(timer);
    if (dialog.isConnected && dialog.open && working(current)) timer = setTimeout(refresh, 2000);
  }
  async function show(job) {
    render(job);
    for (const button of dialog.querySelectorAll('[data-onboard-record]')) {
      const isSelected = button.dataset.onboardRecord === job?.id;
      button.setAttribute('aria-pressed', String(isSelected));
      if (isSelected) button.querySelector('[data-record-status]').textContent = statuses[job.status] || job.status;
    }
    if (job?.status === 'done' && !announced.has(job.id)) { announced.add(job.id); await onApplied(); }
    schedule();
  }
  async function refresh() {
    const id = selected, request = ++sequence;
    if (!id) return;
    try {
      const job = await api(base + '/' + encodeURIComponent(id));
      if (!dialog.isConnected || request !== sequence || selected !== id) return;
      showError(); await show(job);
    } catch (error) { if (dialog.isConnected && request === sequence) { showError(error); schedule(); } }
  }
  async function history(id) {
    if (!historyOnly) {
      selected = id || '';
      if (selected) await refresh(); else render(null);
      return;
    }
    const { jobs } = await api(base);
    $('[data-onboard-records]').innerHTML = jobs.length ? jobs.map(job =>
      `<button type="button" class="onboarding-record" data-onboard-record="${esc(job.id)}" aria-pressed="false">` +
      `<span class="onboarding-record-title">${esc(job.featureName || job.urls?.[0] || job.id)}</span>` +
      `<span class="onboarding-record-meta"><span data-record-status>${esc(statuses[job.status] || job.status)}</span> · ${job.targetFeatureId ? '扩充已有包' : '新建'} · ${job.coverage?.total || 0} 篇文档</span></button>`
    ).join('') : '<p class="muted">暂无接入记录</p>';
    selected = id || jobs[0]?.id || '';
    if (selected) await refresh(); else render(null);
  }
  async function perform(fn) {
    if (busy) return;
    busy = true; showError(); clearTimeout(timer); ++sequence;
    for (const button of dialog.querySelectorAll('button:not([data-onboard-close])')) button.disabled = true;
    syncActions();
    try { const job = await fn(); $('[data-onboard-reply]').value = ''; $('[data-onboard-urls]').value = ''; await history(job.id); }
    catch (error) { showError(error); }
    finally { busy = false; if (dialog.isConnected) { for (const button of dialog.querySelectorAll('button:not([data-onboard-close])')) button.disabled = false; syncActions(); schedule(); } }
  }
  const post = (action, body) => api(base + '/' + encodeURIComponent(selected) + '/' + action, { method: 'POST', body });
  const selections = () => [...dialog.querySelectorAll('[data-doc-url]')].map(row => {
    const included = row.querySelector('[data-doc-include]').checked;
    const doc = (current?.documents || current?.pages || []).find(d => d.url === row.dataset.docUrl) || {};
    const decision = doc.filter || doc.discovery;
    const previous = doc.reason || (['generic', 'navigation', 'unrelated'].includes(decision?.category) ? decision.reason : '');
    const reason = included ? '' : row.querySelector('[data-doc-reason]').value.trim() || (!doc.included ? previous : '') || '用户选择本次不纳入此文档';
    return { url: row.dataset.docUrl, included, role: row.querySelector('[data-doc-role]').value, reason };
  });
  $('[data-onboard-form]')?.addEventListener('submit', event => {
    event.preventDefault(); const form = event.currentTarget;
    void perform(() => api(base, { method: 'POST', body: {
      urls: form.elements.urls.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean), targetFeatureId: form.elements.targetFeatureId.value,
      limits: { pageBudget: Number(form.elements.pageBudget.value), maxDepth: Number(form.elements.maxDepth.value) },
      featureName: form.elements.featureName.value.trim(), scope: form.elements.scope.value.trim(), model: form.elements.model.value === 'custom' ? form.elements.customModel.value.trim() : form.elements.model.value,
    } }));
  });
  $('[name="targetFeatureId"]')?.addEventListener('change', event => {
    const name = $('[name="featureName"]');
    if (!previousTarget) newFeatureName = name.value;
    const target = featureChoices.find(f => f.id === event.target.value);
    name.value = target ? target.name : newFeatureName;
    name.readOnly = Boolean(target); name.required = !target;
    $('[data-onboard-existing-id]').hidden = !target;
    $('[name="featureId"]').value = target?.id || '';
    $('[data-onboard-name-hint]').textContent = target ? '扩充时保留原能力包名称和 ID。' : '英文 ID 会根据文档自动生成，应用前可查看。';
    previousTarget = event.target.value;
  });
  $('[name="model"]')?.addEventListener('change', event => { $('[name="customModel"]').hidden = event.target.value !== 'custom'; });
  const select = id => { if (busy) return; selected = id; ++sequence; clearTimeout(timer); $('[data-onboard-reply]').value = ''; void refresh(); };
  $('[data-onboard-records]')?.addEventListener('click', event => { const button = event.target.closest('[data-onboard-record]'); if (button) select(button.dataset.onboardRecord); });
  $('[data-onboard-supplement]').addEventListener('click', () => void perform(() => post('retry', { continueSupplement: true })));
  $('[data-onboard-retry]').addEventListener('click', () => void perform(() => post('retry', { reply: $('[data-onboard-reply]').value.trim() })));
  $('[data-onboard-cancel]').addEventListener('click', () => void perform(() => post('cancel', {})));
  $('[data-onboard-delete]').addEventListener('click', () => {
    if (busy || current?.status !== 'abandoned') return;
    const panel = $('[data-onboard-delete-confirm]'); panel.hidden = false;
    panel.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    $('[data-onboard-delete-submit]').focus();
  });
  $('[data-onboard-delete-back]').addEventListener('click', () => { $('[data-onboard-delete-confirm]').hidden = true; $('[data-onboard-delete]').focus(); });
  $('[data-onboard-delete-submit]').addEventListener('click', () => {
    if (current?.status === 'abandoned') void perform(() => post('delete', {}));
  });
  $('[data-onboard-abandon]').addEventListener('click', () => void perform(() => post('abandon', {})));
  $('[data-onboard-rescope]').addEventListener('click', () => void perform(() => post('discover', {})));
  $('[data-onboard-confirm]').addEventListener('click', () => {
    const documents = selections(), unread = selectedUnread(documents);
    if (unread.length) { showError(new Error(unreadMessage(unread))); return; }
    if (!documents.some(d => d.included)) { showError(new Error('请至少选择一篇已读取文档后再生成。')); return; }
    void perform(() => post('confirm', { revision: current.scopeRevision, documents }));
  });
  $('[data-onboard-apply]').addEventListener('click', () => void perform(() => post('apply', { revision: current.draftRevision })));
  $('[data-onboard-continue]').addEventListener('click', () => {
    const documents = selections();
    void perform(() => post('discover', { documents, revision: current.scopeRevision }));
  });
  $('[data-onboard-discover]').addEventListener('click', () => {
    const documents = selections(), urls = $('[data-onboard-urls]').value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const limits = { pageBudget: Number($('[data-onboard-budget]').value), maxDepth: Number($('[data-onboard-depth]').value) };
    void perform(() => post('discover', { urls, documents, limits, revision: current.scopeRevision, retryFailed: true }));
  });
  $('[data-onboard-progress]').addEventListener('change', event => {
    if (!event.target.matches('[data-doc-include]')) return;
    const row = event.target.closest('[data-doc-url]'), reason = row.querySelector('[data-doc-reason]');
    if (event.target.checked) reason.value = '';
    else if (!reason.value.trim()) reason.value = '用户选择本次不纳入此文档';
    showError(); syncActions();
  });
  $('[data-onboard-progress]').addEventListener('click', event => {
    const retry = event.target.closest('[data-doc-retry]');
    if (retry) {
      const documents = selections(), url = retry.dataset.docRetry, revision = current.scopeRevision;
      const doc = documents.find(d => d.url === url); doc.included = true; doc.reason = '';
      void perform(() => post('discover', { documents, retryUrls:[url], revision })); return;
    }
    if (!event.target.closest('[data-onboard-exclude-unread]')) return;
    const unread = new Set(current.documents.filter(d => d.status !== 'read').map(d => d.url));
    for (const row of dialog.querySelectorAll('[data-doc-url]')) if (unread.has(row.dataset.docUrl)) {
      row.querySelector('[data-doc-include]').checked = false; row.querySelector('[data-doc-reason]').value = '用户确认本次排除未读取或失败文档';
    }
  });
  $('[data-onboard-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { clearTimeout(timer); ++sequence; dialog.remove(); }, { once: true });
  dialog.showModal(); render(null);
  try {
    await history();
    if (historyOnly) return;
    const capabilities = await api('/api/capabilities');
    featureChoices = capabilities.features || [];
    if (dialog.isConnected) $('[name="targetFeatureId"]').innerHTML = '<option value="">新建能力包</option>' +
      (capabilities.features || []).map(f => `<option value="${esc(f.id)}">扩充：${esc(f.name)} · ${esc(f.id)}</option>`).join('');
  } catch (error) { showError(error); }
}
