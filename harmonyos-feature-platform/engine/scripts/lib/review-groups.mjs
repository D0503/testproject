import {createHash, randomUUID} from 'node:crypto';
import {readFile, writeFile, mkdir, rename, realpath, stat} from 'node:fs/promises';
import {join, relative, isAbsolute} from 'node:path';
import {sdkDeclarationFiles} from './sdk-declarations.mjs';
import {assembleReviewRecords, reviewRecordKey} from './review-submission.mjs';
import {inspectReviewRecordsFormat} from './review-record-format.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const text = value => typeof value === 'string' && !!value.trim();
const outputCollections = ['findings', 'evidence', 'pendingVerifications', 'crossChecks', 'preflightChecks', 'documentReviews', 'crossGroupChecks', 'sdkChecks'];

export function validateReviewGroupPlan(plan, documentIds) {
  if (!documentIds.length || new Set(documentIds).size !== documentIds.length) throw new Error('确认文档为空或 ID 重复，不能分组');
  if (!text(plan?.rationale) || !Array.isArray(plan.groups) || !plan.groups.length || plan.groups.length > documentIds.length)
    throw new Error('模型分组方案须说明规模、主题与分组依据，并提供非空分组');
  const known = new Set(documentIds), seen = new Set();
  const groups = plan.groups.map((group, index) => {
    if (!text(group?.topic) || !text(group.reason) || !Array.isArray(group.documentIds) || !group.documentIds.length)
      throw new Error('模型分组须有主题、具体依据及非空文档清单');
    for (const id of group.documentIds) {
      if (!known.has(id) || seen.has(id)) throw new Error('模型分组含未知或重复分配文档：' + id);
      seen.add(id);
    }
    return {id: `G${String(index + 1).padStart(2, '0')}`, role: 'group', topic: group.topic, reason: group.reason, documentIds: [...group.documentIds]};
  });
  const missing = documentIds.filter(id => !seen.has(id));
  if (missing.length) throw new Error('模型分组遗漏确认文档：' + missing.join(', '));
  return groups;
}

export async function indexReviewSDK(sdk, patterns = []) {
  if (!sdk || !patterns.length) return {status: 'unavailable', reason: !sdk ? '未配置本机 SDK' : '能力未登记 SDK 声明范围', files: [], metadata: []};
  try {
    const root = await realpath(sdk);
    const paths = await sdkDeclarationFiles(root, [...new Set(patterns)]);
    if (!paths.length) return {status: 'unavailable', root, reason: '未找到匹配声明文件', files: [], metadata: []};
    if (paths.length > 300) throw new Error('SDK 声明超过 300 文件预算，须缩小显式范围');
    const files = [];
    for (const path of paths) {
      if ((await stat(path)).size > 4 * 1024 * 1024) throw new Error('SDK 单文件超过 4 MiB 预算：' + path);
      files.push({id: `SDK-${String(files.length + 1).padStart(4, '0')}`, path, sha256: hash(await readFile(path))});
    }
    const metadata = [];
    for (const name of ['sdk-pkg.json', 'openharmony/sdk-pkg.json', 'openharmony/ets/oh-uni-package.json', 'openharmony/ets/sdk-pkg.json', 'hms/ets/oh-uni-package.json']) {
      try { const raw = await readFile(join(root, name), 'utf8'); metadata.push({path: join(root, name), sha256: hash(raw), content: JSON.parse(raw)}); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    return {status: 'available', root, files, metadata, reason: '仅索引声明文件；不代表 API 行为或文档已经核验'};
  } catch (error) { return {status: 'unavailable', reason: error.message, files: [], metadata: []}; }
}

async function atomicJSON(path, value) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', {mode: 0o600});
  await rename(temporary, path);
}

export function checkGroupDispositions(report, aggregate) {
  if (!aggregate) return [];
  const required = aggregate.dispositionCandidateRefs || aggregate.requiredCandidateRefs || [];
  const records = report.groupDispositions || [];
  if (!Array.isArray(records)) return ['groupDispositions 必须为数组'];
  const known = new Set(aggregate.candidateRefs || []), seen = new Set(), errors = [];
  const findings = new Set((Array.isArray(report.findings) ? report.findings : []).map(item => item?.id));
  const pending = new Set((Array.isArray(report.pendingVerifications) ? report.pendingVerifications : []).map(item => item?.id));
  for (const item of records) {
    if (!known.has(item?.id) || seen.has(item.id) || !['retained', 'excluded', 'pending'].includes(item.status) || !text(item.reason)) {
      errors.push('groupDispositions 含未知、重复候选或缺少状态与依据'); continue;
    }
    seen.add(item.id);
    if (item.status === 'retained' && (!Array.isArray(item.findingRefs) || !item.findingRefs.length || item.findingRefs.some(id => !findings.has(id)))) errors.push(`${item.id} 须关联有效 findings`);
    if (item.status === 'pending' && (!Array.isArray(item.pendingRefs) || !item.pendingRefs.length || item.pendingRefs.some(id => !pending.has(id)))) errors.push(`${item.id} 须关联有效待核项`);
    if (item.status === 'excluded' && (item.findingRefs?.length || item.pendingRefs?.length)) errors.push(`${item.id} 排除项不得关联交付问题`);
  }
  for (const ref of required) if (!seen.has(ref)) errors.push(`分组候选 ${ref} 尚未作最终处置，不能静默遗漏`);
  return errors;
}

export function resolveSDKReview(report, aggregate) {
  const summary = structuredClone(aggregate.sdkVerification || {total: 0, verified: 0, pending: 0, notApplicable: 0, pendingIds: []});
  const errors = [], resolved = new Set(), files = new Map(aggregate.sdkIndex.files.map(file => [file.id, file]));
  const evidence = new Map((Array.isArray(report.evidence) ? report.evidence : []).filter(item => item && typeof item === 'object').map(item => [item.id, item]));
  if (report.sdkResolutions !== undefined && !Array.isArray(report.sdkResolutions)) return {summary, errors: ['sdkResolutions 必须为数组']};
  for (const item of report.sdkResolutions || []) {
    const file = files.get(item?.id);
    const supported = Array.isArray(item?.evidenceRefs) && item.evidenceRefs.some(id => {
      const source = evidence.get(id);
      return source?.type === 'sdk' && source.source === file?.path && source.sha256 === file?.sha256 && text(source.version) && text(source.locator);
    });
    if (!file || !(summary.pendingIds || []).includes(item.id) || resolved.has(item.id) || item.status !== 'verified' || !text(item.note) || !supported)
      errors.push(`SDK 续核 ${item?.id || ''} 须关联原待核文件、同版本声明哈希和定位证据`);
    else resolved.add(item.id);
  }
  summary.verified += resolved.size; summary.pending -= resolved.size;
  summary.pendingIds = (summary.pendingIds || []).filter(id => !resolved.has(id));
  return {summary, errors};
}

function validateWorkerResult(value, job, requiredRefs, sdkIndex) {
  if (job.role === 'plan') validateReviewGroupPlan(value.groupPlan, job.documentIds);
  for (const key of outputCollections) {
    if (value[key] === undefined) value[key] = [];
    if (!Array.isArray(value[key]) || value[key].some(item => !reviewRecordKey(key, item)) ||
        new Set(value[key].map(item => reviewRecordKey(key, item))).size !== value[key].length) throw new Error(`${job.id}.${key} 记录或编号无效`);
  }
  if (job.role === 'plan' && outputCollections.some(key => value[key].length)) throw new Error('规划单元只提交分组方案，不得混入技术结论或阅读完成记录');
  for (const finding of value.findings)
    if (!['Blocker', 'High', 'Medium', 'Low', 'Suggestion'].includes(finding.severity) || !text(finding.title))
      throw new Error(`${job.id} 候选缺少标题或有效严重度`);
  if (job.role === 'group') {
    const seen=new Set(value.documentReviews.map(item=>item.id));
    const errors=job.documentIds.filter(id=>!seen.has(id)).map(id=>`${id} 缺少 documentReviews`);
    for (const item of value.documentReviews) {
      if (!job.documentIds.includes(item.id)) errors.push(`${item.id} 不在本组分配范围`);
      if (!['reviewed','partial','unreviewed','blocked'].includes(item.status)) errors.push(`${item.id} status 无效`);
      if (!text(item.note)) errors.push(`${item.id} 缺少 note`);
      if (item.status!=='reviewed' && !text(item.nextAction)) errors.push(`${item.id} 缺少 nextAction`);
    }
    if (errors.length) throw new Error(`${job.id} 须保留全部分配文档的实际阅读状态：${errors.join('；')}`);
  }
  if (job.role === 'cross') {
    const checks = new Map(value.crossGroupChecks.map(item => [item.id, item]));
    for (const ref of requiredRefs) {
      const check = checks.get(ref);
      if (!check || !['confirmed', 'rejected', 'pending'].includes(check.status) || !text(check.reason))
        throw new Error(`跨组复核缺少高风险候选 ${ref} 的结论和依据`);
    }
  }
  if (job.role === 'sdk') {
    const files = new Map(sdkIndex.files.map(item => [item.id, item]));
    const evidence = new Map(value.evidence.map(item => [item.id, item]));
    if (value.sdkChecks.length !== files.size) throw new Error('SDK 核验须覆盖全部索引文件，索引存在不等于已核验');
    for (const check of value.sdkChecks) {
      const file = files.get(check.id);
      if (!file || !['verified', 'pending', 'not_applicable'].includes(check.status) || !text(check.note)) throw new Error('SDK 核验状态、文件或依据无效');
      if (check.status === 'verified' && (!Array.isArray(check.evidenceRefs) || !check.evidenceRefs.some(id => {
        const item = evidence.get(id);
        return item?.type === 'sdk' && item.source === file.path && item.sha256 === file.sha256 && text(item.version) && text(item.locator);
      }))) throw new Error(`SDK ${check.id} 已核验结论缺少同文件、哈希、版本及定位证据`);
    }
  }
}

export async function runReviewGroups({directory, preflight, sdkIndex, identity, invoke, concurrency = 1, shouldStop = () => false, log = async () => {}, onGroupsComplete = () => {}}) {
  if (![1, 2].includes(concurrency)) throw new Error('分组并发只允许 1 或 2');
  await mkdir(directory, {recursive: true});
  await verifyReviewSDK(sdkIndex);
  for (const doc of preflight.documents) {
    if (doc.sourcePath && hash(await readFile(doc.sourcePath)) !== doc.sha256) throw new Error('分组输入快照已变化：' + doc.id);
    if (doc.sourceCaptureRef?.path && hash(await readFile(doc.sourceCaptureRef.path)) !== doc.sourceCaptureRef.sha256)
      throw new Error('分组原始响应已变化：' + doc.id);
  }
  const plan = {version: '2.0', identity, documents: preflight.documents.map(doc => ({id: doc.id, sha256: doc.sha256})), sdkIndex};
  const fingerprint = hash(JSON.stringify(plan));
  const ledgerPath = join(directory, 'ledger.json');
  let ledger;
  try {
    ledger = JSON.parse(await readFile(ledgerPath, 'utf8'));
    if (ledger.fingerprint !== fingerprint) throw new Error('分组输入、SDK 或执行版本已变化，拒绝混用旧结果；请使用当前版本重新执行');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    ledger = {version: '1.0', fingerprint, plan, jobs: {}};
    await atomicJSON(ledgerPath, ledger);
  }
  let persistence = Promise.resolve();
  const save = () => { persistence = persistence.then(() => atomicJSON(ledgerPath, ledger)); return persistence; };
  const results = new Map();
  const documentRefs = [];
  for (const doc of preflight.documents) {
    let sourcePath = doc.sourcePath;
    if (!sourcePath) {
      const inputs = join(directory, 'inputs'); await mkdir(inputs, {recursive: true});
      sourcePath = join(inputs, `${hash(doc.id)}.md`);
      await writeFile(sourcePath, doc.contentMarkdown, {mode: 0o600});
    }
    const content = doc.contentMarkdown ?? await readFile(sourcePath, 'utf8');
    documentRefs.push({id: doc.id, title: doc.title, sourcePath, canonicalUrl: doc.canonicalUrl,
      characters: content.length, lines: content.split('\n').length,
      outline: [...content.matchAll(/^#{1,6}\s+(.+)$/gm)].slice(0, 32).map(match => match[1].slice(0, 200)),
      sha256: doc.sha256, capturedAt: doc.capturedAt, sourceCaptureRef: doc.sourceCaptureRef});
  }
  let currentGroupPlan = null;
  async function execute(job, dependencies = [], requiredRefs = []) {
    if (shouldStop()) throw Object.assign(new Error('分组审查已暂停；已完成结果保留'), {code: 'review_paused'});
    const saved = ledger.jobs[job.id];
    if (saved?.status === 'completed') {
      const rel = relative(await realpath(directory), await realpath(saved.path));
      if (isAbsolute(rel) || rel === '..' || rel.startsWith('../') || rel.startsWith('..\\')) throw new Error('分组缓存路径越界');
      const raw = await readFile(saved.path, 'utf8');
      if (hash(raw) !== saved.sha256) throw new Error('已完成分组结果被修改：' + job.id);
      const value = JSON.parse(raw); validateWorkerResult(value, job, requiredRefs, sdkIndex);
      results.set(job.id, {job, value, path: saved.path});
      await log(`复用已完成审查组 ${job.id}`); return;
    }
    const attempt = (saved?.attempt || 0) + 1;
    const jobDirectory = join(directory, job.id, `attempt-${attempt}`);
    await mkdir(jobDirectory, {recursive: true});
    const context = {version: '1.0', job, documents: documentRefs.filter(doc => job.role !== 'group' || job.documentIds.includes(doc.id)),
      sdkIndex, groupPlan: currentGroupPlan, dependencies, requiredCandidateRefs: requiredRefs, previousAttempt: saved || null,
      preflightCandidates: preflight.preflightCandidates || [], evidenceBudget: {maxPages: 0},
      recovery: {recordsInherited:!!saved?.path, validatedBasePath:saved?.path || null,
        instructions:saved?.path ? '平台继承已校验结果，允许增量提交。' :
          '没有已校验的继承基线，必须重交完整记录；前次原始文件不会自动继承。沿 previousAttempt.contextPath 读取各轮 context.output.recordsPath，修复损坏行并保留其他全部记录，不重复审查或编造已读状态。',
        rawAttemptPaths:Array.from({length:attempt-1},(_,index)=>join(directory,job.id,`attempt-${index+1}`,'records.jsonl'))},
      output: {recordsPath: join(jobDirectory, 'records.jsonl'), resultPath: join(jobDirectory, 'result.json')}};
    const contextPath = join(jobDirectory, 'context.json');
    await atomicJSON(contextPath, context);
    let previousValue = {};
    if (saved?.path) {
      const rel = relative(await realpath(directory), await realpath(saved.path));
      if (isAbsolute(rel) || rel === '..' || rel.startsWith('../') || rel.startsWith('..\\')) throw new Error('分组恢复路径越界');
      const raw = await readFile(saved.path, 'utf8');
      if (hash(raw) !== saved.sha256) throw new Error('分组恢复结果被修改：' + job.id);
      previousValue = JSON.parse(raw);
    }
    ledger.jobs[job.id] = {...saved, status: 'running', attempt, contextPath, startedAt: new Date().toISOString()}; await save();
    await log(`开始审查组 ${job.id}（${job.role}），第 ${attempt} 次执行`);
    try {
      const invocation = await invoke({job, directory: jobDirectory, contextPath, output: context.output});
      const outputFile = async (file, name) => {
        try {return await realpath(file);} catch (error) {
          if (error.code !== 'ENOENT') throw error;
          throw Object.assign(new Error(`${job.id} 未提交 ${name}，不能标记完成。${invocation?.permissionDenied ? '本组日志已记录工具权限拒绝，请检查单元写入授权。' : '请检查本组日志中的中断或写入失败原因。'}原始执行目录保留：${jobDirectory}`, {cause: error}), {code: 'review_output_missing'});
        }
      };
      const resultRel = relative(await realpath(jobDirectory), await outputFile(context.output.resultPath, 'result.json'));
      if (isAbsolute(resultRel) || resultRel === '..' || resultRel.startsWith('../') || resultRel.startsWith('..\\')) throw new Error('分组状态路径越界');
      if ((await stat(context.output.resultPath)).size > 64 * 1024) throw new Error('分组状态文件超过 64 KiB；候选须写入记录文件');
      const result = JSON.parse(await readFile(context.output.resultPath, 'utf8'));
      if (!['completed', 'partial', 'waiting'].includes(result.status) || !text(result.summary)) throw new Error(`${job.id} 返回状态或摘要无效`);
      // Worker-selected paths are never trusted, and raw records are retained for later diagnosis.
      const recordsFile = await outputFile(context.output.recordsPath, 'records.jsonl'), root = await realpath(jobDirectory);
      const rel = relative(root, recordsFile);
      if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + (process.platform === 'win32' ? '\\' : '/'))) throw new Error('分组输出路径越界');
      if ((await stat(recordsFile)).size > 32 * 1024 * 1024) throw new Error('分组记录超过 32 MiB');
      const format=inspectReviewRecordsFormat(await readFile(recordsFile,'utf8'));
      const repairedPath=join(jobDirectory,'records.repaired.jsonl');
      const formatPath=join(jobDirectory,'records-format.json');
      const {content:formattedContent,...formatReport}=format;
      await atomicJSON(formatPath,{...formatReport,originalPath:recordsFile,
        repairedPath:format.repairs.length?repairedPath:null});
      if (format.repairs.length) {
        await writeFile(repairedPath,formattedContent,{mode:0o600,flag:'wx'});
        await log(`${job.id} 格式预检：补全 ${format.repairs.length} 条记录缺失的最外层 }；原文件保留，修复副本仍须完整校验。`);
      }
      if (format.errors.length) throw new Error(`${job.id} 审查记录格式预检发现 ${format.errors.length} 处无法自动修复：`+
        format.errors.slice(0,20).map(item=>`第 ${item.line} 行 ${item.message}`).join('；')+`。全部明细：${formatPath}；保留全部其他记录，修复后完整重交`);
      const value = assembleReviewRecords(formattedContent, previousValue);
      validateWorkerResult(value, job, requiredRefs, sdkIndex);
      const raw = JSON.stringify(value, null, 2) + '\n';
      const outputPath = join(directory, `${job.id}-result-${attempt}.json`);
      await writeFile(outputPath, raw, {mode: 0o600, flag: 'wx'});
      const complete = result.status === 'completed' && (job.role !== 'group' || value.documentReviews.every(doc => doc.status === 'reviewed'));
      ledger.jobs[job.id] = {...ledger.jobs[job.id], status: complete ? 'completed' : 'partial', path: outputPath, sha256: hash(raw), summary: result.summary};
      await save();
      if (!complete) throw new Error(`${job.id} 尚未完成，保留结果以便恢复：${result.summary}`);
      results.set(job.id, {job, value, path: outputPath});
    } catch (error) {
      error.message = `审查单元 ${job.id}（${job.role}）失败：${error.message}`;
      ledger.jobs[job.id] = {...ledger.jobs[job.id], status: ledger.jobs[job.id].status === 'partial' ? 'partial' : 'failed', error: error.message};
      await save(); throw error;
    }
  }
  await execute({id: 'PLAN', role: 'plan', documentIds: preflight.documents.map(doc => doc.id)});
  const groupPlan = results.get('PLAN');
  const groups = validateReviewGroupPlan(groupPlan.value.groupPlan, preflight.documents.map(doc => doc.id));
  currentGroupPlan = groupPlan.value.groupPlan;
  await log(`模型分组方案已校验：${groups.length} 个文档组，覆盖 ${preflight.documents.length} 篇确认资料。依据：${groupPlan.value.groupPlan.rationale}`);
  // Planning is persisted but is not a source of technical findings.
  results.delete('PLAN');
  const jobs = [...groups, ...(sdkIndex.status === 'available' ? [{id: 'SDK', role: 'sdk', documentIds: []}] : [])];
  let cursor = 0, failure = null;
  await Promise.all(Array.from({length: Math.min(concurrency, jobs.length)}, async () => {
    while (!failure && cursor < jobs.length) {
      const job = jobs[cursor++];
      try { await execute(job); } catch (error) { failure ||= error; }
    }
  }));
  if (failure) throw failure;
  await onGroupsComplete();
  const candidates = [...results.entries()].flatMap(([id, {value}]) => value.findings.map(finding => ({ref: `${id}/${finding.id}`, severity: finding.severity})));
  const requiredCandidateRefs = candidates.filter(item => ['Blocker', 'High'].includes(item.severity)).map(item => item.ref);
  const dependencies = [...results.entries()].map(([id, item]) => ({id, path: item.path}));
  await execute({id: 'CROSS', role: 'cross', documentIds: []}, dependencies, requiredCandidateRefs);
  const allCandidates = [...results.entries()].flatMap(([id, {value}]) => value.findings.map(finding => `${id}/${finding.id}`));
  const aggregate = {version: '2.0', fingerprint, ledgerPath, sdkIndex, groupPlanPath: groupPlan.path,
    groupPlan: groupPlan.value.groupPlan, groups: [...results.entries()].map(([id, item]) => ({id, role: item.job.role, path: item.path})),
    candidateRefs: allCandidates, requiredCandidateRefs, dispositionCandidateRefs: allCandidates,
    instructions: '分组结果是候选；主审须复核并整合。各组 ID 只在本组有效，使用 groupId/itemId 追溯；不能直接拼接计分。'};
  aggregate.sdkVerification = {total: sdkIndex.files.length,
    verified: results.get('SDK')?.value.sdkChecks.filter(item => item.status === 'verified').length || 0,
    pending: results.get('SDK')?.value.sdkChecks.filter(item => item.status === 'pending').length || 0,
    notApplicable: results.get('SDK')?.value.sdkChecks.filter(item => item.status === 'not_applicable').length || 0,
    pendingIds: results.get('SDK')?.value.sdkChecks.filter(item => item.status === 'pending').map(item => item.id) || []};
  const aggregatePath = join(directory, 'aggregate.json'); await atomicJSON(aggregatePath, aggregate);
  return {aggregatePath, ledgerPath, aggregate};
}

export async function verifyReviewSDK(index) {
  for (const item of [...(index?.files || []), ...(index?.metadata || [])])
    if (hash(await readFile(item.path)) !== item.sha256) throw new Error('审查绑定的 SDK 声明或版本元数据已变化：' + item.path);
}
