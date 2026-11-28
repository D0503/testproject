import { esc, icon } from './ui.js';
import { appView } from './dom-patch.js';
import { labels } from './task-model.js';
import { artifactRows } from './artifact-list.js';

function actionButtons(t) {
  const pause = ['running', 'queued'].includes(t.status)
    ? `<button class="btn" data-pause="${t.id}">暂停任务</button>`
    : '';
  const cancel = ['running', 'queued', 'pending', 'waiting', 'paused', 'pausing'].includes(t.status)
    ? `<button class="btn danger" data-cancel="${t.id}">取消任务</button>`
    : '';
  const recoverable = ['review', 'development'].includes(t.mode) && ['failed', 'interrupted'].includes(t.status) && t.workspace;
  const restart = (['paused', 'waiting'].includes(t.status) || recoverable)
    ? `<button class="btn" data-restart="${t.id}">使用当前版本重新执行</button>`
    : '';
  const runText = t.status === 'pending' ? '开始执行' : (t.status === 'paused' || recoverable) ? '恢复执行' : '使用当前版本重新执行';
  const run = ['pending', 'failed', 'interrupted', 'cancelled', 'paused'].includes(t.status)
    ? `<button class="btn primary" data-run="${t.id}">${runText}</button>`
    : '';
  const preparation = t.mode === 'development' ? `<button class="btn" data-prepare-verification="${t.id}">验证设置</button>` : '';
  return `<a class="btn" href="#${t.mode}">${icon('back')} 返回列表</a><button class="btn" data-check="${t.id}">运行前检查</button>${preparation}<button class="btn" data-probe="${t.id}">检查模型连接</button>${pause}${cancel}${restart}${run}`;
}

function statusPanels(t) {
  const error = t.errorInfo
    ? `<section id="taskError" class="panel" style="margin-bottom:20px"><div class="panel-body">` +
      `<strong>${esc(t.errorInfo.title)} · ${esc(t.errorInfo.code)}</strong>` +
      `<p>${esc(t.errorInfo.message)}</p><p class="muted">${esc(t.errorInfo.action)}</p></div></section>`
    : '';
  const pauseText =
    t.status === 'pausing' ? '暂停请求已收到，当前阶段完成并通过校验后停止。' : '任务已暂停；恢复会校验已有产物，并从下一阶段继续。';
  const pause =
    t.status === 'pausing' || t.status === 'paused' ? `<div id="taskPause" class="notice">${pauseText}</div>` : '';
  const questions = t.questions?.length ? t.questions.map((q) => `<li>${esc(q)}</li>`).join('') : '';
  const waiting =
    t.status === 'waiting'
      ? `<section id="taskQuestions" class="panel" style="margin-bottom:20px"><div class="panel-head"><h2>${t.waitingForVerificationPreparation ? '验证设置需要处理' : '需要补充信息'}</h2></div>` +
        `<div class="panel-body"><ul>${questions}</ul>` +
        (t.waitingForVerificationPreparation ? `<button class="btn" data-prepare-verification="${t.id}">打开验证设置</button>` : `<label class="field">补充回答<textarea id="taskReply" placeholder="填写问题的回答…"></textarea></label>`) +
        `<button class="btn primary" style="margin-top:12px" data-run="${t.id}">${t.waitingForVerificationPreparation ? '重新检查并继续执行' : '提交并继续执行'}</button></div></section>`
      : '';
  const activity = t.activity ? `<div class="notice">执行器最近输出：${esc(new Date(t.activity.lastActivityAt).toLocaleString('zh-CN'))} · 已静默 ${Math.max(0, Math.floor((Date.now() - t.activity.lastActivityAt) / 1000))} 秒</div>` : '';
  const relatedId = t.validationTaskId || t.reviewTaskId;
  const related = relatedId ? `<div class="notice">${t.validationTaskId ? '关联运行验证' : '关联文档审查'}：<a href="#task/${encodeURIComponent(relatedId)}">查看任务</a> · 两个任务分别记录进度和报告</div>` : '';
  return related + error + pause + waiting + activity;
}

const renderStageIcon = icon;

function pipelineMarkup(t, badge, stagesFor) {
  const stages =
    t.stages || stagesFor(t).map((name, i) => ({ id: String(i), name, status: i < t.stage ? 'completed' : 'pending' }));
  const items = stages
    .map((stage, i) => {
      const stateClass =
        stage.status === 'completed' ? 'passed' : stage.status === 'running' ? 'current' : stage.status;
      const icon = stage.status === 'completed' ? 'check' : stage.status === 'failed' ? 'alert' : null;
      const stateText =
        stage.status === 'completed'
          ? '已完成'
          : stage.status === 'pending'
            ? '未开始'
            : labels[stage.status] || stage.status;
      const duration = stage.durationMs != null ? (stage.durationMs < 1000 ? ` · ${stage.durationMs}ms` : ` · ${Math.round(stage.durationMs / 1000)}秒`) : '';
      return (
        `<div data-key="stage-${esc(stage.id)}" class="stage ${stateClass}" title="${esc(stage.summary || stage.error || labels[stage.status] || '尚未完成')}">` +
        `<i>${icon ? renderStageIcon(icon) : i + 1}</i>${esc(stage.name)}<small class="stage-state">${stateText}${duration}</small></div>`
      );
    })
    .join('');
  return (
    `<section class="panel"><div class="panel-head"><h2>执行流水线</h2>${badge(t)}</div>` +
    `<div class="pipeline">${items}</div></section>`
  );
}

function tabsMarkup(t, detailTab, detailContent) {
  const tabs = [
    ['logs', '任务日志'],
    ['criteria', t.mode === 'review' ? '审查范围与覆盖' : '场景与判据'],
    ['artifacts', '资料与产物'],
  ]
    .map(([v, n]) => `<button class="${detailTab === v ? 'active' : ''}" data-tab="${v}">${n}</button>`)
    .join('');
  return `<section class="panel" style="margin-top:20px"><div class="detail-tabs">${tabs}</div>${detailContent(t)}</section>`;
}

function asideMarkup(t, featureOf, deliveryMarkup) {
  const capabilityVersions = t.capabilityBinding
    ? t.capabilityBinding.features
        .filter((f) => !t.feature || f.id === t.feature)
        .map((f) => f.id + ' ' + (f.packageVersion || '未声明版本'))
        .join('；')
    : '尚未绑定执行版本';
  const rows = [
    ['所属特性', featureOf(t)?.name || '未指定'],
    ['任务目标', t.goal],
    ...(t.mode === 'review' ? [] : [
      ['工程方式', t.target === 'demo' ? '独立 Demo' : t.target === 'existing' ? '现有工程' : '不涉及'],
      ...(t.context?.implement?.demos?.length ? t.context.implement.demos.map(demo => [demo.demoId + ' · ' + demo.scenarioIds.join('、'), demo.project + '；拆分原因：' + demo.reason]) : [['工程路径', t.resultProject || t.project || '未指定']]),
    ]),
    ...(t.mode === 'review' && !t.source ? [] : [['补充资料', t.source || '未补充资料']]),
    ...(t.mode === 'review' ? [] : [['验证环境', t.device]]),
    ...(t.verificationPreparation ? [['已确认环境', {'build-only':'仅构建','real-device':'真机',emulator:'模拟器'}[t.verificationPreparation.kind]], ['已确认设备', t.verificationPreparation.device?.serial || '仅构建'], ['签名状态', t.context?.implement?.demos?.length ? t.context.implement.demos.map(demo => demo.demoId + '：' + (t.verificationPreparation.signingByDemo?.[demo.demoId]?.status === 'configured' ? '已配置' : '按安装要求检查')).join('；') : t.verificationPreparation.signing?.status === 'configured' ? '已配置（安装时验证有效性）' : '按安装要求检查']] : []),
    ...(t.verificationCheck ? [['最近自动检查', t.verificationCheck.ok ? '已通过，复用已确认设置' : t.verificationCheck.reason]] : []),
    ['创建时间', t.date],
    ['执行模型', t.model || t.executionConfig?.model || '历史任务未记录模型'],
    ['能力版本', capabilityVersions],
    ['能力快照', t.capabilityBinding?.engineHash?.slice(0, 12) || '历史任务未记录'],
    ['输出目录', null],
  ]
    .map(
      ([n, v]) =>
        `<div class="meta-row"><small>${n}</small><div>${n === '输出目录' ? deliveryMarkup(t) : esc(v)}</div></div>`,
    )
    .join('');
  return `<aside class="panel"><div class="panel-head"><h2>任务信息</h2></div><div class="panel-body">${rows}</div></aside>`;
}

function deliveryMarkup(t, settings) {
  const full = t.delivery || settings.output || '';
  if (!full) return '<span class="muted">执行时保存到 outputs 目录</span>';
  const label = t.deliveryLabel || (t.delivery ? t.name + '（当前任务目录）' : '默认交付目录');
  return (
    '<strong class="delivery-label">' +
    esc(label) +
    '</strong><div class="delivery-actions"><button class="link-btn" data-copy-output="' +
    esc(t.id) +
    '">复制路径</button></div><details class="delivery-path"><summary>查看完整路径</summary><code>' +
    esc(full) +
    '</code></details>'
  );
}

function detailContentMarkup(t, detailTab, stageLogFilter, featureOf, artifactTypes) {
  if (detailTab === 'logs') {
    const options = (t.stages || [])
      .map((s) => `<option value="${s.id}" ${stageLogFilter === s.id ? 'selected' : ''}>${esc(s.name)}</option>`)
      .join('');
    return (
      `<div class="toolbar"><label for="stageLogFilter">阶段日志</label>` +
      `<select id="stageLogFilter" aria-label="筛选阶段日志"><option value="">全部阶段</option>${options}</select>` +
      `<button class="btn small" id="followLogs" data-action="follow-logs" aria-pressed="true">暂停跟随</button>` +
      `<small id="logStatus" data-preserve-content role="status" aria-live="polite"></small>` +
      `<button class="btn small" id="loadMoreLogs" data-log-task="${t.id}">继续读取日志</button></div>` +
      `<div class="terminal" id="logOutput" data-preserve-content tabindex="0" aria-label="任务日志">正在加载日志…</div>`
    );
  }
  if (detailTab === 'criteria' && t.mode === 'review') {
    const scope = t.context?.prepare?.reviewScope;
    const documents = scope?.documents || (featureOf(t)?.reviewDocuments || []).filter(doc => t.reviewDocuments?.includes(doc.id));
    const rows = documents.map(doc => `<div class="meta-row"><small>${esc(doc.roleLabel || '资料')}</small><div>${esc(doc.title || doc.url || doc.source)}<br><small>${esc(scope ? doc.status === 'included' ? '已纳入审查' : '未抓取，未审查' : '计划审查')}</small></div></div>`).join('');
    const coverage = t.context?.evidence?.coverageSummary;
    const completion = t.context?.evidence?.reviewCompletion;
    const progress = completion ? `<div class="notice"><strong>审查进度：${esc({completed:'审查完成',partial:'部分完成',blocked:'阻塞'}[completion.status] || completion.status)}</strong><p>已完成逐篇阅读 ${esc(completion.reviewedDocuments)}/${esc(completion.totalDocuments)} · 缺失资料 ${esc(completion.missingDocumentCount)} · 待核 ${esc(completion.pendingVerificationIds?.length ?? 0)} 项</p>${(completion.blockReasons || []).map(reason => `<p>阻塞原因：${esc(reason)}</p>`).join('')}${(completion.documents || []).filter(doc => doc.status !== 'reviewed').map(doc => `<p>${esc(doc.id)}：${esc(doc.note)}；续做：${esc(doc.nextAction)}</p>`).join('')}<small>完成状态与质量评分、接入门禁分别表达；续做明细保留在报告中。</small></div>` : '';
    const unresolvedSummary = coverage?.unreviewed !== undefined
      ? `未复核 ${coverage.unreviewed} 项 · 已复核待核 ${coverage.reviewedPending} 项`
      : `未解决 ${coverage?.pending} 项（历史统计未区分）`;
    return `<div class="panel-body"><h3>审查范围</h3>${progress}${rows || '<p class="muted">提供的资料将以准备阶段记录的实际文档清单为准。</p>'}${coverage ? `<p>核验候选 ${coverage.total} 项 · 有效结论 ${coverage.checked} 项 · ${unresolvedSummary} · 未解决关键项 ${coverage.criticalPending ?? 0} 项 · 程序提示 ${coverage.warningCount ?? 0} 条</p>` : ''}<div class="notice">证据页面不自动计入已审查文档。未复核表示模型尚未提交逐项结论，已复核待核表示存在待核理由或证据检查缺口。核验明细以交付报告为准。</div></div>`;
  }
  if (detailTab === 'criteria') {
    const chosen = (featureOf(t)?.scenarios || []).filter((s) => t.scenarios.includes(s.id));
    const rows = t.scenarioSource === 'custom'
      ? `<div class="meta-row"><small>自定义场景</small><div>${esc(t.customScenario)}</div></div>`
      : chosen.length
      ? chosen.map((s) => `<div class="meta-row"><small>${esc(s.id)}</small><div>${esc(s.name)}</div></div>`).join('')
      : '<p class="muted">此任务无开发场景。</p>';
    return `<div class="panel-body"><h3>本次选择的场景</h3>${rows}<div class="notice" style="margin-top:15px">判据来源和验证结论以实际交付报告为准。</div></div>`;
  }
  const upload = t.uploadId
    ? `<div class="artifact-row"><div><h3>补充文档</h3><small class="muted">${esc(t.source)}</small></div>` +
      `<a class="btn small" href="/api/uploads/${encodeURIComponent(t.uploadId)}">下载原文</a></div>`
    : '';
  const artifacts = t.artifacts.length
    ? artifactRows(t.id, t.artifacts, artifactTypes)
    : '<div class="empty"><h3>暂无交付报告</h3>CLI 生成报告并通过校验后显示在这里。</div>';
  return (
    `<div class="panel-body"><div class="artifact-row"><div><h3>任务配置</h3><small class="muted">服务端已保存的任务信息</small></div>` +
    `<button class="btn small" data-config="${t.id}">下载 JSON</button></div>${upload}${artifacts}</div>`
  );
}

export function renderTaskDetail({
  task: t,
  settings,
  head,
  notice,
  badge,
  featureOf,
  stagesFor,
  detailTab,
  stageLogFilter,
  artifactTypes = {},
}) {
  if (!t) {
    appView().html = head('任务不存在', '请刷新列表后重试。', '<a href="#tasks" class="btn">返回工作台</a>') + notice();
    return;
  }
  const delivery = (task) => deliveryMarkup(task, settings);
  const detailContent = (task) => detailContentMarkup(task, detailTab, stageLogFilter, featureOf, artifactTypes);
  appView().html =
    '<div class="task-detail-heading">' + head(esc(t.name), `${esc(t.id)} · ${t.mode === 'review' ? '文档审查' : '开发验证'}`, actionButtons(t)) + '</div>' +
    notice() +
    statusPanels(t) +
    `<div id="taskDetailGrid" class="detail-grid"><div>` +
    pipelineMarkup(t, badge, stagesFor) +
    tabsMarkup(t, detailTab, detailContent) +
    `</div>` +
    asideMarkup(t, featureOf, delivery) +
    `</div>`;
}
