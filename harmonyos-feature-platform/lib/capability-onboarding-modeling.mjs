import { documentChunks, documentChunkVersion } from './capability-onboarding-chunks.mjs';
import { documentId } from './capability-onboarding-plan.mjs';
import { sha256 } from './capability-onboarding-docs.mjs';

export const modelingVersion = 'summary-modeling-v2';
export const modelingLimits = Object.freeze({ maxRounds: 3, maxPartsPerRound: 4, maxCharacters: 144000, durationMs: 30 * 60 * 1000 });
const nonempty = (value, max) => typeof value === 'string' && value.trim() && value.length <= max;

export function validateModelingReview(result, documents) {
  const ids = documents.map(d => d.id).sort();
  if (Array.isArray(result?.documentIds)) {
    const missing = ids.filter(id => !result.documentIds.includes(id));
    const extra = result.documentIds.filter(id => !ids.includes(id));
    const duplicates = result.documentIds.filter((id, index, all) => all.indexOf(id) !== index);
    if (missing.length || extra.length || duplicates.length) throw Object.assign(new Error(
      `结构检查文档ID不匹配；缺失：${JSON.stringify(missing)}；未知：${JSON.stringify(extra)}；重复：${JSON.stringify(duplicates)}。documentIds 必须逐字复制 context.documents[].id，不得使用分片ID或改写哈希。`), { codeCategory: 'model_validation' });
  }
  if (!result || typeof result.ready !== 'boolean' || !nonempty(result.notes, 4000) ||
    !Array.isArray(result.documentIds) || result.documentIds.length !== ids.length ||
    JSON.stringify([...result.documentIds].sort()) !== JSON.stringify(ids) ||
    !Array.isArray(result.gaps) || result.gaps.length > 20 || result.ready !== (result.gaps.length === 0))
    throw new Error('结构检查必须覆盖全部已确认资料，并返回明确的就绪状态、结构说明及缺口');
  if (result.draft != null && JSON.stringify(result.draft).length > 16000) throw Object.assign(new Error('结构提纲过大，请仅保留主题和ID，不展开完整场景'), {codeCategory:'output_limit'});
  if (result.draft != null && (typeof result.draft !== 'object' || Array.isArray(result.draft) || JSON.stringify(result.draft).length > 16000))
    throw new Error('能力结构草稿无效或过大');
  const seen = new Set();
  for (const gap of result.gaps) {
    const doc = documents.find(d => d.id === gap?.documentId);
    if (!nonempty(gap?.id, 100) || seen.has(gap.id) || !nonempty(gap.field, 200) || !nonempty(gap.missing, 1500))
      throw new Error('建模缺口须有唯一ID、受影响字段和具体缺失信息');
    if (!doc || !doc.parts.some(p => p.id === gap.partId))
      throw new Error('补读只能定位已确认文档的现有分片；需要新增来源时请重新确认范围');
    seen.add(gap.id);
  }
  return result;
}

async function reduceNotes(items, runAI, signal, label, maxSize) {
  let current = items, level = 0;
  while (JSON.stringify(current).length > maxSize) {
    const next = [];
    for (let index = 0; index < current.length; index += 4) {
      const analyses = current.slice(index, index + 4);
      const context = { mergeScope: 'reused-summaries', coverageMeaning: 'summary-records-only', analyses };
      const result = await runAI('merge', `${modelingVersion}-${label}-${level}-${sha256(JSON.stringify(context))}`, context, signal);
      if (!result) return null;
      next.push({ coveredParts: result.coveredParts, notes: result.notes });
    }
    if (JSON.stringify(next).length >= JSON.stringify(current).length) throw new Error('摘要归并未收敛，请缩小范围；不会退回全量正文重分析');
    current = next; level++;
  }
  return current;
}

export async function prepareCapabilityModeling({ job, fingerprint, contract, existing, loadPage, loadSummary,
  readState, saveState, onProgress, runAI, signal: parentSignal }) {
  const timeout = new AbortController(), timer = setTimeout(() => timeout.abort(), modelingLimits.durationMs);
  const signal = AbortSignal.any([parentSignal, timeout.signal]);
  let state;
  const save = async () => {
    await saveState(state);
    await onProgress({ modeling: {
      version: modelingVersion, fingerprint, reusedDocuments: state.reusedDocuments, limitedSummaries: state.limitedSummaries,
      rounds: state.rounds, readParts: state.supplements.length, readCharacters: state.readCharacters,
      gaps: state.review?.gaps || [], ready: state.ready, budgetBlocked: state.budgetBlocked || false,
      limitReason: state.limitReason || '', limits: state.limits,
    }, batches: [...state.supplements.map(s => ({ id: s.partId, documents: [s.url], status: 'done' })),
      ...(state.pending?.requests.filter(r => !state.supplements.some(s => s.partId === r.partId)) || [])
        .map(r => ({ id: r.partId, documents: [r.url], status: 'pending' }))] });
  };
  const waitForBudget = async reason => {
    state.budgetBlocked = true; state.limitReason = reason; await save();
    await onProgress({ status: 'waiting', stage: 'model', question: `定向补读达到${reason}保护边界，仍有 ${state.review?.gaps.length || 0} 个结构缺口。已有摘要与补读结果已保存；可点击“继续补读”增加本次额度，或重新确认范围。` });
    return null;
  };
  try {
    state = await readState();
    if (!state || state.version !== modelingVersion || state.fingerprint !== fingerprint) {
      state = { version: modelingVersion, fingerprint, rounds: 0, readCharacters: 0, supplements: [], ready: false,
        limits: { ...modelingLimits }, reusedDocuments: 0, limitedSummaries: 0, catalog: [], analyses: [] };
      for (const doc of job.documents.filter(d => d.included)) {
        if (signal.aborted) throw new Error('结构建模已暂停');
        const page = await loadPage(doc);
        const parts = documentChunks({ ...doc, content: page.content });
        const stored = await loadSummary(doc);
        const valid = stored?.sha256 === doc.sha256 && stored?.chunkVersion === documentChunkVersion &&
          stored.parts?.length === parts.length && parts.every(p => stored.parts.some(s => s.id === p.id && s.offset === p.offset && s.length === p.length));
        const legacy = doc.filter?.sha256 === doc.sha256 && typeof doc.filter.summary === 'string' && doc.filter.summary.trim();
        let records;
        if (valid) {
          records = stored.parts.map(p => ({ coveredParts: ['summary:' + p.id], notes: JSON.stringify({ url: doc.url, sha256: doc.sha256,
            offset: p.offset, length: p.length, sectionPath: p.sectionPath, summary: p.summary || '', category: p.category,
            informationGaps: p.summary ? [] : ['只有相关性分类，尚无可复用的内容摘要'] }) }));
          state.reusedDocuments++;
        } else {
          records = [{ coveredParts: ['summary:' + doc.id], notes: JSON.stringify({ url: doc.url, sha256: doc.sha256,
            summary: legacy ? doc.filter.summary : '', coverage: legacy ? 'legacy-summary-coverage-unknown' : 'no-reusable-summary',
            limitation: '不能据此宣称完整正文覆盖；仅按影响结构的具体缺口请求补读，不要默认重读全文。' }) }];
          if (legacy) state.reusedDocuments++;
          state.limitedSummaries++;
        }
        const reduced = await reduceNotes(records, runAI, signal, doc.id, 24000);
        if (!reduced) return null;
        state.analyses.push({ url: doc.url, coveredParts: reduced.flatMap(r => r.coveredParts), notes: JSON.stringify(reduced.map(r => r.notes)) });
        state.catalog.push({ id: doc.id || documentId(doc.url), url: doc.url, title: doc.title, sha256: doc.sha256,
          summaryCoverage: valid ? 'screening-parts' : legacy ? 'legacy-limited' : 'missing',
          parts: parts.map(({ id, offset, length, sectionPath, sections, partIndex, partCount }) => ({ id, offset, length, sectionPath, sections, partIndex, partCount })) });
      }
      await save();
    }
    const allowance = job.modelingAllowance;
    if (allowance?.fingerprint === fingerprint) state.limits = { ...state.limits, ...allowance.limits };
    state.budgetBlocked = false; state.limitReason = ''; await save();
    while (true) {
      if (signal.aborted) throw new Error('结构建模已暂停');
      if (state.pending) {
        if (!state.pending.started && state.rounds >= state.limits.maxRounds) return await waitForBudget('轮数');
        if (!state.pending.started) { state.rounds++; state.pending.started = true; await save(); }
        for (const request of state.pending.requests) {
          if (state.supplements.some(s => s.partId === request.partId)) continue;
          const doc = job.documents.find(d => d.included && d.id === request.documentId);
          const page = await loadPage(doc);
          const part = documentChunks({ ...doc, content: page.content }).find(p => p.id === request.partId);
          if (!part || doc.sha256 !== state.catalog.find(d => d.id === doc.id)?.sha256) throw new Error('补读来源已变化，请重新确认范围');
          if (state.readCharacters + part.length > state.limits.maxCharacters) return await waitForBudget('正文规模');
          const previous = state.supplements.filter(s => s.url === doc.url).at(-1)?.globalConstraints || [];
          await onProgress({ stage: 'analyze' });
          const context = { analysisPurpose: 'gap-fill', requestedGaps: request.gaps, documents: [part], documentUrl: doc.url,
            globalConstraints: previous, requireGlobalConstraints: part.partCount > 1, targetFeatureId: job.targetFeatureId };
          const result = await runAI('analyze', `${modelingVersion}-read-${sha256(JSON.stringify(context))}`, context, signal);
          if (!result) return null;
          state.supplements.push({ documentId: doc.id, url: doc.url, sha256: doc.sha256, partId: part.id,
            coveredParts: result.coveredParts, notes: result.notes, globalConstraints: result.globalConstraints || [], length: part.length, gaps: request.gaps });
          state.readCharacters += part.length; await save();
        }
        state.pending = null; await save();
      }
      const analyses = await reduceNotes([...state.analyses, ...state.supplements.map(s => ({ url: s.url, coveredParts: s.coveredParts, notes: s.notes, globalConstraints: s.globalConstraints }))], runAI, signal, 'all', 80000);
      if (!analyses) return null;
      if (state.ready) return { analyses, documents: state.catalog, draft: state.review?.draft, notes: state.review?.notes };
      await onProgress({ stage: 'model' });
      const context = { modelingVersion, contract, existing, documents: state.catalog, analyses,
        coverageMeaning: 'Reusable summaries and explicitly supplemented excerpts, not complete reanalysis.',
        completedPartIds: state.supplements.map(s => s.partId), previousDraft: state.review?.draft || null,
        maxPartsPerRound: modelingLimits.maxPartsPerRound };
      if (JSON.stringify(context).length > 600000) throw new Error('摘要和来源索引超过安全输入范围，请缩小接入范围后继续');
      const review = await runAI('model', `${modelingVersion}-review-${sha256(JSON.stringify(context))}`, context, signal);
      if (!review) return null;
      validateModelingReview(review, state.catalog);
      state.review = review;
      if (review.ready) { state.ready = true; await save(); return { analyses, documents: state.catalog, draft: review.draft, notes: review.notes }; }
      const requests = new Map();
      for (const gap of review.gaps) {
        const doc = state.catalog.find(d => d.id === gap.documentId);
        if (state.supplements.some(s => s.partId === gap.partId)) {
          await save();
          await onProgress({ status: 'waiting', stage: 'model', question: `缺口“${gap.missing}”对应内容已补读，仍无法确定结构。请补充说明或重新确认资料范围，不能循环重读相同分片。` });
          return null;
        }
        const request = requests.get(gap.partId) || { documentId: doc.id, url: doc.url, partId: gap.partId, gaps: [] };
        request.gaps.push({ id: gap.id, field: gap.field, missing: gap.missing }); requests.set(gap.partId, request);
      }
      if (requests.size > modelingLimits.maxPartsPerRound) throw new Error('单轮补读超过4个分片，请按最关键的结构缺口规划');
      state.pending = { started: false, requests: [...requests.values()] }; await save();
    }
  } catch (error) {
    if (!parentSignal.aborted && timeout.signal.aborted && state) return await waitForBudget('执行时长');
    throw error;
  } finally { clearTimeout(timer); }
}
