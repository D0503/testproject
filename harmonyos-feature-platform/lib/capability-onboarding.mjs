import { generateCapabilityPackage, validateGenerationResult } from './capability-onboarding-generation.mjs';
import { modelingVersion, modelingLimits, validateModelingReview, prepareCapabilityModeling } from './capability-onboarding-modeling.mjs';
import { mkdir, readdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createSkillEditor } from './skill-editor.mjs';
import { loadCapabilities } from './capabilities.mjs';
import { engineFiles } from './capability-versions.mjs';
import { validModel, taskModelDefaults } from './model-config.mjs';
import { reject, optional, text } from './http.mjs';
import { onboardingUrl, documentLinks, documentLinkDetails, fetchOnboardingDocument, sha256 } from './capability-onboarding-docs.mjs';
import { generateCapability } from './capability-onboarding-ai.mjs';
import { discoveryOptions, documentId, scopeFingerprint, documentBatches, reviewRoles,
  mergeCapability, registerConfirmedDocuments, nextPackageVersion } from './capability-onboarding-plan.mjs';

import { documentChunkVersion, updateGlobalConstraints } from './capability-onboarding-chunks.mjs';
import { screeningPolicy, screeningCategories, normalizeScreeningResult } from './capability-onboarding-screening.mjs';
import { explorationLimits, validateExplorationPlan, explorationStopLabels } from './capability-onboarding-exploration.mjs';

const jobId = /^ON-[a-f0-9-]{36}$/;
const running = new Set(['pending', 'running', 'queued', 'cancelling', 'abandoning']);
const statuses = [...running, 'scope_review', 'awaiting_apply', 'waiting', 'failed', 'interrupted', 'cancelled', 'abandoned', 'done'];
const stages = ['model', 'crawl', 'explore', 'filter', 'scope', 'analyze', 'merge', 'generate', 'validate', 'apply'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string');
const normalizeUrls = input => {
  const values = input.urls ?? (input.url ? [input.url] : []);
  if (!strings(values)) reject('官网链接必须为字符串数组');
  try { return [...new Set(values.map(url => onboardingUrl(url)))]; } catch (e) { reject(e.message); }
};
const limitsFor = (input, previous) => { try { return discoveryOptions(input, previous); } catch (e) { reject(e.message); } };

function selectionDetails(doc, item) {
  const provided = optional(typeof item.reason === 'string' ? item.reason.trim() : item.reason, '排除原因', 1000);
  const decision = doc.filter || doc.discovery;
  const previous = doc.reason?.trim() || (['generic', 'navigation', 'unrelated'].includes(decision?.category) ? decision.reason : '') || '';
  const reason = item.included ? '' : provided || (!doc.included ? previous : '') || '用户选择本次不纳入此文档';
  const manualSelection = Boolean(doc.manualSelection || doc.included !== item.included ||
    (item.role != null && doc.role !== item.role) || (!item.included && provided && provided !== previous));
  return { reason, manualSelection };
}

export async function createCapabilityOnboarding({ engineRoot, dataRoot, settings = () => ({}),
  fetchDocument = fetchOnboardingDocument, generate = generateCapability, resolveExecutable,
  withExecutionSlot = async (run, { signal }) => run(signal) } = {}) {
  const home = path.join(dataRoot, 'capability-onboarding'), jobs = new Map(), writes = new Map();
  await mkdir(home, { recursive: true });
  let active = null, stopping = false, queue = Promise.resolve();
  const directory = id => path.join(home, id);
  const serial = fn => { const next = queue.then(fn); queue = next.catch(() => {}); return next; };
  const find = id => { if (!jobId.test(id || '') || !jobs.has(id)) reject('接入记录不存在', 404); return jobs.get(id); };
  async function atomic(file, value) {
    await mkdir(path.dirname(file), { recursive: true });
    const temp = file + '.' + randomUUID() + '.tmp';
    await writeFile(temp, JSON.stringify(value, null, 2), { mode: 0o600 }); await rename(temp, file);
  }
  async function persist(job) {
    const value = structuredClone(job);
    const next = (writes.get(job.id) || Promise.resolve()).then(() => atomic(path.join(directory(job.id), 'job.json'), value));
    writes.set(job.id, next.catch(() => {})); await next;
  }
  async function update(job, patch) { Object.assign(job, patch, { updatedAt: new Date().toISOString() }); await persist(job); }
  async function log(job, message) {
    job.logs.push({ at: new Date().toISOString(), message: String(message).slice(0, 4000) });
    job.logs = job.logs.slice(-300); await persist(job);
  }
  const publicJob = job => structuredClone({ ...job,
    pages: (job.documents || job.pages || []).filter(d => d.status === 'read' || !d.status),
    coverage: { total: job.documents?.length || 0, included: job.documents?.filter(d => d.included).length || 0,
      excluded: job.documents?.filter(d => !d.included).length || 0, read: job.documents?.filter(d => d.status === 'read').length || 0,
      failed: job.documents?.filter(d => d.status === 'failed').length || 0, pending: job.documents?.filter(d => d.status === 'pending').length || 0 } });
  const idle = async job => {
    if (stopping) reject('服务正在停止', 503);
    if (active && !running.has(active.job.status)) await active.promise;
    if (active) reject('已有自动接入任务正在执行，请等待完成或暂停', 409);
    if (['abandoned', 'abandoning'].includes(job?.status)) reject('本次接入已取消，不能继续；请新建接入任务', 409);
    if (job?.status === 'unreadable') reject('接入记录不可读取，请先修复原文件并重启服务', 409);
  };
  for (const name of await readdir(home)) {
    if (!jobId.test(name)) continue;
    try {
      const job = JSON.parse(await readFile(path.join(home, name, 'job.json'), 'utf8'));
      if (!job || job.id !== name || !statuses.includes(job.status) || !strings(job.urls) || !job.urls.length || !validModel(job.model) ||
        !stages.includes(job.stage) || !strings(job.replies) || !Array.isArray(job.logs) ||
        !job.logs.every(x => object(x) && typeof x.at === 'string' && typeof x.message === 'string') ||
        !Array.isArray(job.pages) || !job.pages.every(x => object(x) && typeof x.url === 'string' && typeof x.title === 'string' && (x.warnings == null || strings(x.warnings))) ||
        (job.changes != null && (!Array.isArray(job.changes) || !job.changes.every(x => object(x) && typeof x.path === 'string' && typeof x.kind === 'string'))) ||
        (job.validation?.warnings != null && !strings(job.validation.warnings)) ||
        !Number.isFinite(Date.parse(job.createdAt))) throw new Error('接入记录结构无效');
      job.urls.forEach(url => onboardingUrl(url));
      if (job.schemaVersion === 2) {
        if (!Array.isArray(job.documents) || !job.documents.every(d => object(d) && typeof d.url === 'string' &&
          typeof d.title === 'string' && typeof d.included === 'boolean' && reviewRoles.includes(d.role) &&
          ['pending', 'read', 'failed'].includes(d.status) && Number.isInteger(d.depth) && d.depth >= 0)) throw new Error('文档清单结构无效');
        job.documents.forEach(d => onboardingUrl(d.url));
        job.limits = discoveryOptions(job.limits);
        if (job.targetFeatureId && !/^[a-z][a-z0-9-]*$/.test(job.targetFeatureId)) throw new Error('特性 ID 无效');
      }
      if (running.has(job.status)) {
        let applied = false;
        if (job.stage === 'apply' && job.packageHash) {
          const item = (await loadCapabilities(engineRoot)).features.find(f => f.id === job.featureId);
          applied = item?.packageHash === job.packageHash;
        }
        const abandoning = job.status === 'abandoning';
        job.status = abandoning ? 'abandoned' : applied ? 'done' : 'interrupted';
        job.error = abandoning || applied ? '' : '服务已重启，可从已保存的文档和批次继续。';
        if (abandoning) job.abandonedAt = new Date().toISOString();
        await persist(job);
      }
      jobs.set(name, job);
    } catch {
      jobs.set(name, { id: name, status: 'unreadable', stage: 'load', urls: [], documents: [], logs: [], pages: [], replies: [],
        createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString(),
        error: `接入记录无法读取、格式无效或恢复失败，原文件已保留。请修复记录后重启服务：${path.join(home, name, 'job.json')}` });
    }
  }
  const pageFile = (job, url) => path.join(directory(job.id), 'pages', sha256(url) + '.json');
  async function cachedPage(job, doc) {
    const page = JSON.parse(await readFile(pageFile(job, doc.url), 'utf8'));
    if (page.url !== doc.url || typeof page.content !== 'string' || sha256(page.content) !== doc.sha256) throw new Error('文档快照缺失或已变化，请重新读取：' + doc.url);
    return page;
  }
  function addDocument(job, url, parent = null, depth = 0, origin = 'input') {
    const current = job.documents.find(d => d.url === url);
    if (current) {
      if (origin === 'input') { current.origin = 'input'; current.included = true; current.reason = ''; }
      if (parent && !current.parents.includes(parent)) current.parents.push(parent);
      if (depth < current.depth) { current.depth = depth; current.parent = parent; }
      return current;
    }
    if (job.documents.length >= 10000) throw new Error('发现链接超过10000条保护上限；已保存清单，请缩小范围后继续');
    const doc = { id: documentId(url), url, title: url, origin, depth, parent, parents: parent ? [parent] : [],
      included: true, role: /references/.test(url) ? 'api' : /design/.test(url) ? 'ux' : 'guide', status: 'pending', reason: '', warnings: [] };
    job.documents.push(doc); return doc;
  }
  async function discover(job, parentSignal, input = {}) {
    job.scopeConfirmed = false; job.scopeRevision++; job.modeling = null; job.modelingAllowance = null; job.generation = null;
    const timeout = new AbortController(), timer = setTimeout(() => timeout.abort(), explorationLimits.durationMs);
    const signal = AbortSignal.any([parentSignal, timeout.signal]);
    const state = { rounds: 0, plans: 0, fetched: 0, goal: '读取输入文档，建立特性范围', gaps: [], stop: '', reason: '', startedAt: new Date().toISOString() };
    await update(job, { stage: 'crawl', exploration: state, boundary: '', filterWarning: '', batches: [], validation: null, changes: [], fingerprint: null, candidateFeatureId: null });
    const stop = (kind, reason) => {
      const descriptions = {
        budget: `本次已达到 ${job.limits.pageBudget} 篇读取上限，候选已保存，可继续探索。`,
        depth: `仍有候选超出 ${job.limits.maxDepth} 层发现边界，可在高级设置中调整深度。`,
        rounds: '已达到本次探索的读取批次或规划次数上限，候选已保存，可继续探索。',
        time: '本次探索已满30分钟，已中断当前调用并保存清单，可继续探索。',
        single: '已完成指定文档读取，本次没有展开其他候选。',
      };
      state.stop = kind; state.reason = reason || descriptions[kind] || explorationStopLabels[kind];
    };
    const retryUrls = new Set(input.retryUrls || []), considered = new Set();
    try {
      await rm(path.join(directory(job.id), 'skill-editor'), { recursive: true, force: true });
      await rm(path.join(directory(job.id), 'baseline.json'), { force: true });
      for (const doc of job.documents) if (retryUrls.has(doc.url)) doc.status = 'pending';
      while (!state.stop) {
        if (signal.aborted) throw new Error('探索已暂停');
        const unread = job.documents.filter(d => d.included && d.status === 'pending' && (!input.only || retryUrls.has(d.url)));
        const eligible = unread.filter(d => d.depth <= job.limits.maxDepth);
        const remaining = job.limits.pageBudget - state.fetched;
        if (remaining <= 0 && eligible.length) { stop('budget'); break; }
        if (eligible.length && (state.rounds >= explorationLimits.maxRounds || state.plans >= explorationLimits.maxPlans)) { stop('rounds'); break; }
        // Explicit inputs, manual inclusions and single-page retries always take precedence.
        let batch = eligible.filter(d => d.origin === 'input' || d.manualSelection || retryUrls.has(d.url)).slice(0, Math.min(explorationLimits.batchSize, remaining));
        if (!batch.length && !input.only) {
          // Screen already-read snapshots before planning, including resumed/older jobs.
          await filterDocuments(job, signal);
          if (job.filterWarning) { stop('filter_error', job.filterWarning); break; }
          const candidates = eligible.filter(d => !considered.has(d.id)).slice(0, explorationLimits.candidateBatchSize);
          if (!candidates.length) {
            // Reassess previous gaps after the last selected batch has actually been read.
            if (!unread.length && state.gaps.length && !job.documents.some(d => d.included && d.status === 'failed') && state.plans < explorationLimits.maxPlans) {
              const context = await explorationContext(job, [], 0);
              state.plans++; state.goal = '复核最后一批文档是否补齐覆盖缺口';
              try {
                const final = await ai(job, signal, 'explore', 'explore-' + sha256(JSON.stringify(context)), context);
                state.gaps = final.gaps; state.reason = final.reason;
              } catch (error) {
                if (signal.aborted) throw error;
                stop('model_error', '覆盖缺口复核未完成，原清单已保留：' + String(error.message).slice(0, 1000)); break;
              }
            }
            if (unread.some(d => d.depth > job.limits.maxDepth)) stop('depth');
            else if (unread.length || job.documents.some(d => d.included && d.status === 'failed') || state.gaps.length) stop('uncertain', state.reason || '保留待判断候选或读取缺失，请核对范围。');
            else stop(state.plans ? 'converged' : 'exhausted', state.reason || '当前没有需要继续读取的相关链接；不代表文档已完整覆盖。');
            break;
          }
          const context = await explorationContext(job, candidates, Math.min(explorationLimits.batchSize, remaining));
          state.plans++; state.goal = '评估覆盖缺口，选择下一批相关文档';
          await update(job, { stage: 'explore' });
          let plan;
          try {
            plan = await ai(job, signal, 'explore', 'explore-' + sha256(JSON.stringify(context)), context);
          } catch (error) {
            if (signal.aborted) throw error;
            stop('model_error', '自动探索规划未完成，候选与原选择已保留：' + String(error.message).slice(0, 1000)); break;
          }
          state.gaps = plan.gaps; state.reason = plan.reason; state.goal = plan.reason;
          for (const doc of candidates) considered.add(doc.id);
          for (const decision of plan.excluded) {
            const doc = job.documents.find(d => d.id === decision.id);
            if (doc.origin === 'input' || doc.manualSelection) continue;
            doc.included = false; doc.reason = decision.reason;
            doc.discovery = { category: decision.category, reason: decision.reason, at: new Date().toISOString(), basis: 'link-context' };
          }
          batch = plan.selected.map(item => {
            const doc = job.documents.find(d => d.id === item.id);
            doc.discovery = { category: 'uncertain', reason: item.reason, at: new Date().toISOString(), basis: 'link-context' };
            return doc;
          });
          job.scopeRevision++;
          await log(job, `探索计划：${plan.reason}；本批读取 ${batch.length} 篇，排除 ${plan.excluded.length} 篇`);
          if (!batch.length) continue; // Examine other candidate windows before declaring convergence.
        }
        if (!batch.length) { stop(input.only ? 'single' : unread.length ? 'depth' : 'exhausted'); break; }
        state.rounds++;
        await update(job, { stage: 'crawl', status: 'running' });
        for (const doc of batch) {
          if (signal.aborted) throw new Error('探索已暂停');
          state.fetched++;
          await log(job, `探索第 ${state.rounds} 轮 · 读取 ${state.fetched}/${job.limits.pageBudget}：${doc.url}`);
          try {
            const page = await fetchDocument(doc.url, { directory: path.join(directory(job.id), 'fetch'), signal });
            if (signal.aborted) throw new Error('探索已暂停');
            if (typeof page.content !== 'string' || !page.content.trim() || page.content.length > 600000) throw new Error('官网正文为空或超过单篇上限');
            const links = documentLinks(page.content, doc.url);
            await atomic(pageFile(job, doc.url), { url: doc.url, content: page.content, links });
            Object.assign(doc, { status: 'read', title: String(page.title || doc.url), contentLength: page.content.length, sha256: sha256(page.content),
              warnings: Array.isArray(page.warnings) ? page.warnings.map(String) : [], linkCount: links.length, error: '' });
            for (const link of documentLinkDetails(page.content, doc.url)) {
              const candidate = addDocument(job, link.url, doc.url, doc.depth + 1, 'link');
              if (candidate.title === candidate.url && link.title) candidate.title = link.title;
              candidate.linkContexts ||= {};
              if (Object.keys(candidate.linkContexts).length < 2 || candidate.linkContexts[doc.url]) candidate.linkContexts[doc.url] = link.context;
            }
          } catch (error) {
            if (signal.aborted) throw error;
            Object.assign(doc, { status: 'failed', error: String(error.message).slice(0, 2000) });
          }
          job.scopeRevision++; await persist(job);
        }
        await filterDocuments(job, signal);
        if (job.filterWarning) stop('filter_error', job.filterWarning);
      }
    } catch (error) {
      if (parentSignal.aborted || !timeout.signal.aborted) throw error;
      stop('time');
    } finally { clearTimeout(timer); }
    state.completedAt = new Date().toISOString();
    job.explorationHistory = [...(job.explorationHistory || []), structuredClone(state)].slice(-100);
    await update(job, { status: 'scope_review', stage: 'scope', error: '',
      boundary: `${explorationStopLabels[state.stop]}：${state.reason}。范围仍需确认，探索收敛不代表资料完整覆盖。` });
    await log(job, '探索与文档清单已保存，请确认接入范围；未读取和失败项不会被静默略过。');
  }
  async function explorationContext(job, candidates, maxSelected) {
    const pages = new Map(), items = [];
    for (const doc of candidates) {
      const sources = [];
      for (const url of doc.parents.slice(0, 2)) {
        const parent = job.documents.find(d => d.url === url && d.status === 'read');
        if (!parent) continue;
        if (!pages.has(url)) pages.set(url, await cachedPage(job, parent));
        const content = pages.get(url).content, position = content.indexOf(doc.url);
        sources.push({ url, title: parent.title, relevance: parent.filter || null,
          linkContext: doc.linkContexts?.[url] || (position < 0 ? '' : content.slice(Math.max(0, position - 350), position + doc.url.length + 350)) });
      }
      items.push({ id: doc.id, url: doc.url, title: doc.title, depth: doc.depth, sources });
    }
    const target = job.targetFeatureId ? (await loadCapabilities(engineRoot)).features.find(f => f.id === job.targetFeatureId) : null;
    return { screeningPolicy, candidates: items, maxSelected, featureName: job.featureName, seedUrls: job.urls,
      existingFeature: target ? { id: target.id, name: target.name, description: target.description } : null,
      // Bounded evidence summaries come from full-text screening, never presented as full coverage.
      documents: job.documents.filter(d => d.status === 'read').map(d => ({ id: d.id, url: d.url, title: d.title,
        included: d.included, filter: d.filter ? { category: d.filter.category, reason: d.filter.reason.slice(0, 500), summary: (d.filter.summary || '').slice(0, 1000) } : null })).slice(-80),
      omittedReadSummaries: Math.max(0, job.documents.filter(d => d.status === 'read').length - 80),
      previousGaps: job.exploration.gaps, scope: job.scope, replies: job.replies,
      remainingBudget: job.limits.pageBudget - job.exploration.fetched, maxDepth: job.limits.maxDepth };
  }
  async function filterDocuments(job, signal) {
    const basis = sha256(JSON.stringify([screeningPolicy, job.scope, job.replies, job.model, job.featureName, job.targetFeatureId]));
    const candidates = job.documents.filter(d => d.status === 'read' && !d.manualSelection && (d.filter?.sha256 !== d.sha256 || d.filter?.basis !== basis));
    job.filterWarning = '';
    if (!candidates.length) return;
    const pages = [];
    for (const doc of candidates) pages.push({ ...doc, content: (await cachedPage(job, doc)).content });
    const decisions = new Map();
    const target = job.targetFeatureId ? (await loadCapabilities(engineRoot)).features.find(f => f.id === job.targetFeatureId) : null;
    try {
      for (const [index, documents] of documentBatches(pages).entries()) {
        const key = 'filter-' + sha256(JSON.stringify({ screeningPolicy, documents, scope: job.scope, replies: job.replies, model: job.model, name: job.featureName, target: job.targetFeatureId }));
        const result = await ai(job, signal, 'filter', key, { documents,
          screeningPolicy, featureName: job.featureName, targetFeatureId: job.targetFeatureId,
          existingFeature: target ? { id: target.id, name: target.name, description: target.description } : null,
          seedUrls: job.urls, scopeConfirmed: false });
        if (!result || !Array.isArray(result.decisions) || result.decisions.length !== documents.length) throw new Error('筛选结果缺少完整文档分片');
        const seen = new Set();
        for (const item of result.decisions) {
          const part = documents.find(d => d.id === item.id);
          if (!part || seen.has(item.id) || !screeningCategories.includes(item.category) ||
            typeof item.reason !== 'string' || !item.reason.trim() || item.reason.length > 1000) throw new Error('筛选结论无效');
          seen.add(item.id);
          const list = decisions.get(part.url) || [];
          list.push({ id: part.id, offset: part.offset, length: part.length, sectionPath: part.sectionPath, category: item.category, reason: item.reason, summary: item.summary || '' }); decisions.set(part.url, list);
        }
        await log(job, `自动筛选批次 ${index + 1} 已完成`);
      }
      for (const doc of candidates) {
        const parts = decisions.get(doc.url);
        // Any relevant or uncertain fragment prevents automatic exclusion of the entire page.
        const selected = parts.find(p => p.category === 'core') || parts.find(p => p.category === 'dependency') ||
          parts.find(p => p.category === 'uncertain') || parts[0];
        await atomic(path.join(directory(job.id), 'summaries', `${doc.id}-${doc.sha256}.json`), { sha256: doc.sha256, chunkVersion: documentChunkVersion, parts });
        const exclude = ['generic', 'unrelated', 'navigation'].includes(selected.category);
        doc.filter = { ...selected, summary: parts.map(p => p.summary).filter(Boolean).join('\n').slice(0, 6000), sha256: doc.sha256, basis, at: new Date().toISOString() };
        if (exclude) { doc.included = false; doc.reason = selected.reason; }
        else { doc.included = true; doc.reason = ''; }
      }
      job.scopeRevision++;
    } catch (error) {
      if (signal.aborted) throw error;
      job.filterWarning = '自动筛选未完成，保留原选择，请人工确认或继续发现后重试：' + String(error.message).slice(0, 1000);
      await log(job, job.filterWarning);
    }
    await persist(job);
  }
  async function ai(job, signal, phase, key, context) {
    const fingerprint = scopeFingerprint(job);
    const cache = path.join(directory(job.id), 'results', fingerprint, key + '.json');
    try {
      const cached = JSON.parse(await readFile(cache, 'utf8'));
      if (phase === 'generate' && context.generationUnit) validateGenerationResult(cached, context.generationUnit);
      if (phase === 'model') validateModelingReview(cached, context.documents);
      if (phase === 'explore') validateExplorationPlan(cached, context.candidates, context.maxSelected);
      return phase === 'filter' ? normalizeScreeningResult(cached, context.documents) : cached;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    await update(job, { status: 'queued', stage: phase });
    await log(job, '等待平台执行名额：' + key);
    let result = await withExecutionSlot(async admittedSignal => {
      if (admittedSignal.aborted) throw new Error('任务已暂停');
      await update(job, { status: 'running', stage: phase, recovery: null });
      return generate({ directory: path.join(directory(job.id), 'ai', fingerprint, key), model: job.model,
        context: { ...context, phase, scope: job.scope, replies: job.replies, expectedFeatureName: job.requestedFeatureName || job.featureName || null }, signal: admittedSignal,
        log: message => log(job, message), resolveExecutable,
        onRecovery: recovery => update(job, { recovery: { ...recovery, phase } }),
        validateResult: (value, { afterFailure } = {}) => {
          if (typeof value?.question === 'string' && value.question.trim()) return;
          if (phase === 'model') validateModelingReview(value, context.documents);
          else if (phase === 'generate' && context.generationUnit) validateGenerationResult(value, context.generationUnit);
          else if (afterFailure && phase === 'merge' && context.contract && (!object(value?.feature) || !object(value?.scenarios) || !Array.isArray(value.scenarios.scenarios) || typeof value.routing !== 'string')) throw new Error('能力包输出不完整');
          else if (phase === 'filter') normalizeScreeningResult(value, context.documents);
          else if (phase === 'explore') validateExplorationPlan(value, context.candidates, context.maxSelected);
          else if (!object(value)) throw new Error('AI 输出必须为 JSON 对象');
        } });
    }, { signal });
    if (signal.aborted) throw new Error('任务已暂停');
    if (job.recovery) await update(job, { recovery: null });
    if (typeof result?.question === 'string' && result.question.trim()) {
      if (phase === 'filter' || phase === 'explore') throw new Error('探索与筛选阶段应保留待判断项，不应请求补充信息');
      await update(job, { status: 'waiting', question: result.question.slice(0, 4000) }); return null;
    }
    if (!object(result)) throw new Error('AI 输出必须为 JSON 对象');
    if (phase === 'generate' && context.generationUnit) validateGenerationResult(result, context.generationUnit);
    if (phase === 'model') validateModelingReview(result, context.documents);
    if (phase === 'explore') validateExplorationPlan(result, context.candidates, context.maxSelected);
    if (phase === 'filter') {
      result = normalizeScreeningResult(result, context.documents);
      for (const warning of result.screeningWarnings) await log(job, warning);
    }
    if (phase === 'analyze' && context.documentUrl) {
      if (context.requireGlobalConstraints && !Array.isArray(result.globalConstraints)) throw new Error('长文档分析必须返回 globalConstraints（没有可确认全篇约束时返回空数组）');
      const doc = job.documents.find(d => d.url === context.documentUrl);
      const page = await cachedPage(job, doc);
      result.globalConstraints = updateGlobalConstraints(context.globalConstraints || [], result.globalConstraints, page.content);
    }
    if (phase === 'analyze' || (phase === 'merge' && !context.contract)) {
      const expected = [...new Set(phase === 'analyze' ? context.documents.map(d => d.id) : context.analyses.flatMap(a => a.coveredParts))].sort();
      if (!strings(result.coveredParts) || JSON.stringify([...new Set(result.coveredParts)].sort()) !== JSON.stringify(expected) ||
        typeof result.notes !== 'string' || !result.notes.trim() || result.notes.length > 12000)
        throw new Error('批次输出缺少完整分片覆盖或有效分析摘要；可继续重试该批次');
    }
    await atomic(cache, result); return result;
  }
  async function buildDraft(job, signal) {
    const root = directory(job.id), editor = createSkillEditor({ engineRoot, dataRoot: root });
    let draft = await editor.create();
    const baseFile = path.join(root, 'baseline.json');
    let baseline;
    try { baseline = JSON.parse(await readFile(baseFile, 'utf8')); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const registry = JSON.parse((await editor.read('capabilities/registry.json')).content);
      const target = job.targetFeatureId ? registry.features.find(f => f.id === job.targetFeatureId) : null;
      if (job.targetFeatureId && !target) throw new Error('待扩充的能力包不存在');
      baseline = { registry, target, scenarios: target ? JSON.parse((await editor.read(target.scenarios)).content) : null, baseHash: draft.baseHash };
      await atomic(baseFile, baseline);
    }
    if (baseline.baseHash !== draft.baseHash) throw new Error('草稿基线已变化，请重新确认范围');
    job.generationBaseHash = baseline.baseHash;
    const pages = [];
    for (const doc of job.documents.filter(d => d.included)) {
      const page = await cachedPage(job, doc);
      pages.push({ ...doc, contentLength: page.content.length });
    }
    const contract = await readFile(new URL('../engine/references/development/capability-contract.md', import.meta.url), 'utf8');
    const fingerprint = scopeFingerprint(job);
    await update(job, { fingerprint, stage: 'model' });
    const readOptional = async file => {
      try { return JSON.parse(await readFile(file, 'utf8')); }
      catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    };
    const modeling = await prepareCapabilityModeling({ job, fingerprint, contract,
      existing: baseline.target ? { feature: baseline.target, scenarios: baseline.scenarios } : null,
      loadPage: doc => cachedPage(job, doc),
      loadSummary: doc => readOptional(path.join(root, 'summaries', `${doc.id}-${doc.sha256}.json`)),
      readState: () => readOptional(path.join(root, 'modeling', fingerprint + '.json')),
      saveState: state => atomic(path.join(root, 'modeling', fingerprint + '.json'), state),
      onProgress: patch => update(job, patch),
      runAI: (phase, key, context, childSignal) => ai(job, childSignal, phase, key, context), signal });
    if (!modeling) return;
    const reduced = modeling.analyses;
    const validator = await readFile(new URL('../engine/scripts/lib/capability-tools.mjs', import.meta.url), 'utf8');
    const sample = JSON.parse(await readFile(new URL('../engine/capabilities/float-view/scenarios.json', import.meta.url), 'utf8')); sample.scenarios = sample.scenarios.slice(0, 1);
    const errors = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const generationContext = { analyses: reduced, structureDraft: modeling.draft, modelingNotes: modeling.notes, contract, validator, example: sample,
        documents: pages.map(({ content, links, ...doc }) => doc), existing: baseline.target ? { feature: baseline.target, scenarios: baseline.scenarios } : null,
        expectedFeatureId: job.targetFeatureId || job.candidateFeatureId || null,
        expectedFeatureName: job.requestedFeatureName || job.featureName || null,
        existingFeatures: baseline.registry.features.map(({ id, displayName, aliases }) => ({ id, displayName, aliases })), errors };
      const output = await generateCapabilityPackage({context:generationContext,
        readState:()=>readOptional(path.join(root,'generation',fingerprint + '.json')),
        saveState:state=>atomic(path.join(root,'generation',fingerprint + '.json'),state),
        onProgress:patch=>update(job,{stage:'generate',...patch}),
        runAI:(phase,key,context,childSignal)=>ai(job,childSignal,phase,key,context),signal});
      if (!output) return;
      try {
        const feature = output.feature;
        if (!feature || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(feature.id || '') || feature.id.length > 64 || ['constructor', 'prototype'].includes(feature.id)) throw new Error('特性 ID 无效');
        if (baseline.target && feature.id !== baseline.target.id) throw new Error('扩充不能改变特性 ID');
        const displayName = baseline.target?.displayName || job.requestedFeatureName || text(feature.displayName, '特性名称', 100);
        const aliases = feature.aliases || [];
        if (!strings(aliases) || aliases.length > 40 || aliases.some(x => !x.trim() || x.length > 100)) throw new Error('特性别名无效');
        const others = baseline.registry.features.filter(f => f.id !== job.targetFeatureId);
        const names = new Set(others.flatMap(f => [f.id, f.displayName, ...(f.aliases || [])]).map(s => s.trim().toLowerCase()));
        if ([feature.id, displayName, ...aliases].some(s => names.has(s.trim().toLowerCase()))) throw new Error('特性 ID、名称或别名已存在，请选择扩充已有能力包');
        if (job.candidateFeatureId && job.candidateFeatureId !== feature.id) throw new Error('生成与修复不能改变已确定的特性 ID：' + job.candidateFeatureId);
        if (!job.candidateFeatureId) { job.candidateFeatureId = feature.id; await persist(job); }
        if (!output.scenarios || output.scenarios.featureId !== feature.id || !Array.isArray(output.scenarios.scenarios) ||
          (!baseline.target && !output.scenarios.scenarios.length)) throw new Error('场景文档特性 ID 必须一致，新特性至少需要一个场景');
        const prefix = `capabilities/${feature.id}/`;
        if (!baseline.target && (await engineFiles(engineRoot)).some(f => f.name.startsWith(prefix))) throw new Error('新能力包目录已存在');
        for (const entry of output.scenarios.entryPoints || []) {
          const url = onboardingUrl(entry.officialUrl);
          const previous = baseline.scenarios?.entryPoints?.find(e => e.snapshotId === entry.snapshotId && onboardingUrl(e.officialUrl) === url);
          if (!previous && !pages.some(p => p.url === url)) throw new Error('官方入口没有本次已确认的正文来源：' + url);
          entry.officialUrl = url;
        }
        for (const doc of job.documents.filter(d => d.included)) {
          const entry = baseline.scenarios?.entryPoints?.find(e => onboardingUrl(e.officialUrl) === doc.url);
          const previous = baseline.scenarios?.reviewDocuments?.find(d => d.snapshotId === entry?.snapshotId);
          if (previous && previous.role !== doc.role) throw new Error('已登记文档类别与确认类别冲突，请重新确认范围并保留原类别：' + doc.url);
        }
        let scenarios = mergeCapability(baseline.scenarios, output.scenarios);
        scenarios = registerConfirmedDocuments(scenarios, job.documents);
        if (!baseline.target) scenarios.displayName = displayName;
        const version = baseline.target ? nextPackageVersion(baseline.target.packageVersion) : '1.0.0';
        const scenarioPath = baseline.target?.scenarios || prefix + 'scenarios.json';
        // Existing routing and policy files are never overwritten by extension generation.
        const routing = baseline.target ? '' : output.routing;
        if (typeof routing !== 'string' || routing.length > 200000) throw new Error('routing 必须为 Markdown 字符串');
        const registration = baseline.target ? { ...baseline.target, packageVersion: version,
          aliases: [...new Set([...(baseline.target.aliases || []), ...aliases])] } : {
          id: feature.id, displayName, aliases, description: optional(feature.description, '特性描述', 1000), status: 'ready',
          scenarios: scenarioPath, ...(routing.trim() ? { routingReference: prefix + 'routing.md' } : {}), packageVersion: version, schemaVersion: '1.0' };
        const write = async (file, content) => { draft = await editor.write({ revision: draft.revision, path: file, content }); };
        await update(job, { stage: 'validate' });
        await write(scenarioPath, JSON.stringify(scenarios, null, 2) + '\n');
        if (routing.trim()) await write(prefix + 'routing.md', routing);
        else if (!baseline.target && draft.files.some(f => f.path === prefix + 'routing.md')) draft = await editor.remove({ revision: draft.revision, path: prefix + 'routing.md' });
        await write('capabilities/registry.json', JSON.stringify({ ...baseline.registry, features: baseline.target ?
          baseline.registry.features.map(f => f.id === feature.id ? registration : f) : [...baseline.registry.features, registration] }, null, 2) + '\n');
        const review = await editor.review({ revision: draft.revision });
        await update(job, { validation: { ok: review.ok, errors: review.errors, warnings: review.warnings }, changes: review.changes });
        if (!review.ok) throw new Error(review.errors.join('\n'));
        if (draft.currentHash !== baseline.baseHash) throw new Error('engine 已在其他位置修改，请重新确认范围后生成草稿');
        const item = (await loadCapabilities(path.join(root, 'skill-editor/draft'))).features.find(f => f.id === feature.id);
        await update(job, { status: 'awaiting_apply', stage: 'validate', featureId: feature.id, featureName: displayName,
          packageVersion: version, packageHash: item.packageHash, draftRevision: draft.revision,
          summary: String(output.summary || '').slice(0, 5000), scenarioCount: scenarios.scenarios.length, error: '' });
        await log(job, '能力结构生成与校验完成，请查看摘要复用、补读记录和文件差异，确认后应用。'); return;
      } catch (error) {
        errors.push(String(error.message).slice(0, 12000)); await log(job, '校验未通过：' + error.message);
        if (attempt === 2) throw error;
      }
    }
  }
  async function applyDraft(job, signal) {
    if (!job.scopeConfirmed || job.fingerprint !== scopeFingerprint(job)) throw new Error('文档范围已变化，请重新确认');
    if (signal.aborted) throw new Error('任务已暂停');
    const editor = createSkillEditor({ engineRoot, dataRoot: directory(job.id) });
    await update(job, { stage: 'apply' });
    await editor.apply({ revision: job.draftRevision });
    await update(job, { status: 'done', error: '', completedAt: new Date().toISOString() });
    await log(job, `能力包已应用，版本 ${job.packageVersion}；实际审查及构建运行结果须由后续任务确认。`);
  }
  async function launch(job, phase, input = {}) {
    await idle(job);
    const operation = { job, controller: new AbortController() }; active = operation;
    Object.assign(job, { status: 'running', question: '', error: '' });
    operation.promise = Promise.resolve().then(async () => {
      await persist(job);
      if (operation.controller.signal.aborted) throw new Error('任务已暂停');
      return phase === 'discover' ? discover(job, operation.controller.signal, input) :
        phase === 'apply' ? applyDraft(job, operation.controller.signal) : buildDraft(job, operation.controller.signal);
    }).catch(async error => {
      await update(job, { status: operation.abandoned ? 'abandoning' : operation.controller.signal.aborted ? (stopping ? 'interrupted' : 'cancelled') : 'failed', error: String(error.message).slice(0, 12000) });
    }).finally(async () => {
      // Cancellation wins even when a successful stage finishes concurrently with the request.
      if (operation.abandoned) {
        await update(job, { status: 'abandoned', error: '', question: '', abandonedAt: new Date().toISOString() });
        await log(job, '本次接入已取消；记录与快照保留，不再继续探索或生成。');
      }
      if (active === operation) active = null;
    });
    return publicJob(job);
  }
  return {
    list: () => [...jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(job => {
      return structuredClone({ id:job.id, urls:job.urls, targetFeatureId:job.targetFeatureId, status:job.status,
        stage:job.stage, featureId:job.featureId, featureName:job.featureName, packageVersion:job.packageVersion,
        createdAt:job.createdAt, updatedAt:job.updatedAt, error:job.error,
        coverage:{total:job.documents?.length || job.pages?.length || 0} });
    }),
    get: id => publicJob(find(id)),
    create: input => serial(async () => {
      await idle(); const urls = normalizeUrls(input);
      if (!urls.length) reject('请提供同一特性的官网文档链接');
      const targetFeatureId = optional(input.targetFeatureId, '已有特性', 64);
      const features = (await loadCapabilities(engineRoot)).features;
      const target = targetFeatureId ? features.find(f => f.id === targetFeatureId) : null;
      if (targetFeatureId && !target) reject('待扩充的能力包不存在');
      const featureName = target ? target.name : text(input.featureName, '能力包名称', 100);
      if (!target && features.some(f => [f.id, f.name, ...(f.aliases || [])].some(name => name.trim().toLowerCase() === featureName.toLowerCase())))
        reject('能力包名称与已有名称、ID或别名重复，请选择扩充已有能力包');
      const model = input.model || settings().modelDefaults?.development || taskModelDefaults.development;
      if (!validModel(model)) reject('请选择有效的 OpenCode 模型 provider/model');
      const now = new Date().toISOString(), id = 'ON-' + randomUUID();
      const job = { schemaVersion: 2, id, urls, targetFeatureId, featureName, requestedFeatureName: target ? null : featureName, scope: optional(input.scope, '接入范围', 3000), model,
        limits: limitsFor(input.limits), scopeRevision: 1, scopeConfirmed: false, documents: [], batches: [], replies: [],
        status: 'pending', stage: 'crawl', logs: [], pages: [], createdAt: now, updatedAt: now };
      for (const url of urls) addDocument(job, url);
      await mkdir(directory(id)); jobs.set(id, job); await persist(job); return launch(job, 'discover');
    }),
    discover: (id, input = {}) => serial(async () => {
      const job = find(id); await idle(job);
      if (job.status === 'done') reject('已应用的记录不能更改，请新建扩充接入');
      if (!job.documents) {
        job.schemaVersion = 2; job.documents = []; job.scopeRevision = 1; job.scopeConfirmed = false; job.limits = limitsFor({});
        for (const url of job.urls) addDocument(job, url);
      }
      if (input.revision != null && input.revision !== job.scopeRevision) reject('文档清单已变化，请刷新后操作', 409);
      const candidate = structuredClone(job);
      candidate.limits = limitsFor(input.limits, job.limits);
      if (input.documents) {
        if (!Array.isArray(input.documents)) reject('文档选择无效');
        const seen = new Set();
        for (const item of input.documents) {
          const doc = candidate.documents.find(d => d.url === item?.url);
          if (!doc || seen.has(doc.url) || typeof item.included !== 'boolean') reject('文档选择无效');
          seen.add(doc.url);
          const details = selectionDetails(doc, item);
          Object.assign(doc, details, { included: item.included });
          if (item.role != null) { if (!reviewRoles.includes(item.role)) reject('文档类别无效'); doc.role = item.role; }
        }
      }
      for (const url of normalizeUrls(input)) { if (!candidate.urls.includes(url)) candidate.urls.push(url); addDocument(candidate, url); }
      let retryUrls = input.retryFailed ? candidate.documents.filter(d => d.included && d.status === 'failed').map(d => d.url) : [];
      if (input.retryUrls != null) {
        retryUrls = normalizeUrls({urls:input.retryUrls});
        if (retryUrls.some(url => !candidate.documents.some(d => d.url === url && d.included))) reject('重试文档必须存在且已纳入');
      }
      Object.assign(job, candidate);
      return launch(job, 'discover', { retryUrls, only: input.retryUrls != null });
    }),
    confirm: (id, input = {}) => serial(async () => {
      const job = find(id); await idle(job);
      if (job.status !== 'scope_review') reject('请先完成文档发现并确认范围', 409);
      if (job.filterWarning || ['filter_error', 'model_error'].includes(job.exploration?.stop)) reject('自动筛选尚未完成，请先继续探索或重试，不能将未筛选清单直接确认为接入范围', 409);
      if (input.revision !== job.scopeRevision) reject('文档清单已变化，请刷新后确认', 409);
      if (!Array.isArray(input.documents) || input.documents.length !== job.documents.length) reject('必须逐项确认完整文档清单');
      if (!input.documents.every(d => object(d) && typeof d.url === 'string')) reject('文档清单结构无效');
      const selections = new Map(input.documents.map(d => [d.url, d]));
      if (selections.size !== job.documents.length) reject('文档清单存在重复或缺失');
      const docs = job.documents.map(doc => {
        const item = selections.get(doc.url);
        if (!item || typeof item.included !== 'boolean' || !reviewRoles.includes(item.role)) reject('文档范围或类别无效');
        const details = selectionDetails(doc, item);
        return { ...doc, ...details, included: item.included, role: item.role };
      });
      const unread = docs.filter(d => d.included && d.status !== 'read');
      if (unread.length) reject(`选中的 ${unread.length} 篇文档尚未成功读取：${unread.slice(0,5).map(d => String(d.title || d.url).slice(0,80)).join('、')}。请重试读取或明确排除后再确认；超出深度时可调整发现边界。`);
      if (!docs.some(d => d.included)) reject('至少纳入一篇文档');
      job.documents = docs; job.scopeConfirmed = true; job.confirmedAt = new Date().toISOString(); job.stage = 'model';
      await log(job, `范围已确认，纳入 ${docs.filter(d => d.included).length} 篇文档，开始生成能力包。`);
      return launch(job, 'generate');
    }),
    apply: (id, input = {}) => serial(async () => {
      const job = find(id); await idle(job);
      if (job.status !== 'awaiting_apply') reject('当前记录尚未完成校验', 409);
      if (input.revision !== job.draftRevision) reject('草稿已变化，请刷新差异后确认', 409);
      return launch(job, 'apply');
    }),
    retry: (id, input = {}) => serial(async () => {
      const job = find(id); await idle(job);
      if (!['failed', 'interrupted', 'waiting', 'cancelled'].includes(job.status)) reject('当前接入状态不能继续', 409);
      const reply = optional(input.reply, '补充说明', 6000);
      if (input.continueSupplement != null && typeof input.continueSupplement !== 'boolean') reject('继续补读参数无效');
      if (input.continueSupplement) {
        if (job.status !== 'waiting' || !job.modeling?.budgetBlocked) reject('当前没有待继续的补读额度', 409);
        job.modelingAllowance = { fingerprint: job.modeling.fingerprint, limits: {
          maxRounds: job.modeling.limits.maxRounds + modelingLimits.maxRounds,
          maxCharacters: job.modeling.limits.maxCharacters + modelingLimits.maxCharacters } };
        await log(job, '继续定向补读，复用已有摘要和完成的分片结果。');
      }
      if (job.status === 'waiting' && !reply && !input.continueSupplement) reject('请先补充问题的回答');
      if (reply) job.replies.push(reply);
      if (!job.documents) {
        job.schemaVersion = 2; job.documents = []; job.scopeRevision = 1; job.limits = limitsFor({});
        for (const url of job.urls) addDocument(job, url);
      }
      return launch(job, job.scopeConfirmed ? 'generate' : 'discover', { retryUrls: job.documents.filter(d => d.status === 'failed').map(d => d.url) });
    }),
    cancel: id => serial(async () => {
      const job = find(id);
      if (['abandoned', 'abandoning'].includes(job.status)) reject('本次接入已取消', 409);
      if (job.stage === 'apply' && running.has(job.status)) reject('能力包正在原子应用，请等待完成', 409);
      if (active?.job.id !== id) reject('该接入任务未在执行', 409);
      const operation = active;
      await update(job, { status: 'cancelling' }); operation.controller.abort(); return publicJob(job);
    }),
    abandon: id => serial(async () => {
      const job = find(id);
      if (['abandoned', 'abandoning'].includes(job.status)) return publicJob(job);
      if (job.status === 'done') reject('接入已应用，不能取消', 409);
      if (job.status === 'unreadable') reject('记录不可读取，不能取消', 409);
      if (job.stage === 'apply' && running.has(job.status)) reject('能力包正在原子应用，请等待完成', 409);
      if (active?.job.id === id) {
        const operation = active; operation.abandoned = true;
        await update(job, { status: 'abandoning' }); operation.controller.abort();
      } else {
        await update(job, { status: 'abandoned', error: '', question: '', abandonedAt: new Date().toISOString() });
        await log(job, '本次接入已取消；记录与快照保留，不再继续探索或生成。');
      }
      return publicJob(job);
    }),
    remove: id => serial(async () => {
      const job = find(id);
      if (stopping) reject('服务正在停止', 503);
      if (job.status !== 'abandoned') reject('仅可删除已取消的接入记录，请先取消任务并等待停止', 409);
      if (active?.job.id === id) await active.promise;
      await writes.get(id);
      await rm(directory(id), { recursive: true, force: true });
      writes.delete(id); jobs.delete(id);
      return { deleted: true };
    }),
    async shutdown() {
      stopping = true;
      if (active) { if (active.job.stage !== 'apply') active.controller.abort(); await active.promise; }
      await Promise.all(writes.values());
    },
  };
}
