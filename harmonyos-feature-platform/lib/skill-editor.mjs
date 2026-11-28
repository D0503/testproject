import { mkdir, readFile, writeFile, rm, cp, rename, access } from 'node:fs/promises';
import { renameSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { engineFiles, filesHash } from './capability-versions.mjs';
import { loadCapabilities } from './capabilities.mjs';
import { engineSkillName } from './engine-skill.mjs';
import { reject } from './http.mjs';
const exec = promisify(execFile);
const editable = (name) => /\.(md|json|mjs|js|txt)$/.test(name);
export function createSkillEditor({ engineRoot, dataRoot }) {
  const home = path.join(dataRoot, 'skill-editor'), draft = path.join(home, 'draft'), metaFile = path.join(home, 'meta.json');
  const baseline = path.join(home, 'baseline');
  let queue = Promise.resolve();
  const serial = (fn) => { const result = queue.then(fn); queue = result.catch(() => {}); return result; };
  const files = (root) => engineFiles(root);
  const hash = async (root) => filesHash(await files(root));
  async function meta() { try { return JSON.parse(await readFile(metaFile, 'utf8')); } catch (e) { if (e.code === 'ENOENT') reject('请先创建草稿', 409); throw e; } }
  async function saveMeta(value) { const temp = metaFile + '.tmp'; await writeFile(temp, JSON.stringify(value)); await rename(temp, metaFile); }
  function safe(name) {
    if (typeof name !== 'string' || !name || name.length > 500 || name.includes('\\') || name.split('/').some((p) => !p || p === '.' || p === '..' || p.startsWith('.')) || path.isAbsolute(name) || name.split('/').some((p) => ['evals','node_modules','outputs','data','release'].includes(p))) reject('文件路径无效');
    return path.join(draft, name);
  }
  async function checkRevision(revision) { const m = await meta(); if (m.revision !== revision) reject('草稿已被其他页面修改，请重新打开', 409); return m; }
  async function baselineFiles(m) {
    if (m.hasBaseline) return files(baseline);
    if (await hash(engineRoot) !== m.baseHash) reject('原版本已变化，无法恢复此旧草稿的文件', 409);
    return files(engineRoot);
  }
  async function state() {
    let m; try { m = await meta(); } catch (e) { if (e.status !== 409) throw e; }
    const currentHash = await hash(engineRoot);
    const entries = await files(m ? draft : engineRoot);
    return { draft: !!m, revision: m?.revision, baseHash: m?.baseHash, currentHash, files: entries.map((f) => ({ path: f.name, size: f.data.length, editable: editable(f.name) })) };
  }
  async function diff() {
    const before = new Map((await files(engineRoot)).map((f) => [f.name, f]));
    const after = new Map((await files(draft)).map((f) => [f.name, f]));
    return [...new Set([...before.keys(), ...after.keys()])].sort().filter((name) => before.get(name)?.sha256 !== after.get(name)?.sha256).map((name) => ({ path: name, kind: !before.has(name) ? '新增' : !after.has(name) ? '删除' : '修改', before: editable(name) ? before.get(name)?.data.toString() || '' : '[二进制文件]', after: editable(name) ? after.get(name)?.data.toString() || '' : '[二进制文件]' }));
  }
  async function validate() {
    const errors = [], warnings = [];
    const entries = await files(draft);
    const names = new Set(entries.map((f) => f.name));
    for (const name of ['SKILL.md','capabilities/registry.json', ...['prepare-review','validate-report','validate-development-report','freeze-snapshot','derive-criteria','verify-development','validate-implementation','extract-json','render-report','render-development-report','render-device-report','snapshot-url'].map((name) => `scripts/${name}.mjs`)])
      if (!names.has(name)) errors.push(`平台必需文件缺失：${name}`);
    const skill = entries.find((f) => f.name === 'SKILL.md')?.data.toString() || '';
    const frontmatter = skill.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1] || '';
    if (!new RegExp(`^name: ${engineSkillName}\\s*$`, 'm').test(frontmatter) || !/^description:[ \t]*\S/m.test(frontmatter)) errors.push('SKILL.md 必须包含固定 name 和非空 description 的 frontmatter');
    for (const f of entries) {
      const text = f.data.toString();
      try {
        if (f.name.endsWith('.json')) JSON.parse(text);
        if (/\.(mjs|js)$/.test(f.name)) {
          await exec(process.execPath, ['--check', path.join(draft, f.name)], { timeout: 10000, maxBuffer: 65536 });
          for (const match of text.matchAll(/(?:from\s*|import\s*\(|import\s*)['"](\.[^'"]+)['"]/g)) {
            const target = path.posix.normalize(path.posix.join(path.posix.dirname(f.name), match[1]));
            if (target.startsWith('../') || !names.has(target)) errors.push(`${f.name}：模块引用不存在或越界 ${match[1]}`);
          }
        }
        if (f.name.endsWith('.md')) for (const match of text.matchAll(/\]\(([^\s)]+)\)/g)) {
          const ref = match[1].split('#')[0];
          if (!ref || /^(?:[a-z]+:|\/)/i.test(ref) || /[<>]/.test(ref)) continue;
          const target = path.posix.normalize(path.posix.join(path.posix.dirname(f.name), ref));
          if (target.startsWith('../') || !names.has(target)) errors.push(`${f.name}：引用不存在或越界 ${ref}`);
        }
      } catch (e) { errors.push(`${f.name}：${e.stderr || e.message}`); }
    }
    try { await loadCapabilities(draft); } catch (e) { errors.push(e.message); }
    try {
      const registry = JSON.parse(await readFile(path.join(draft, 'capabilities/registry.json'), 'utf8'));
      const { loadCapability } = await import('../engine/scripts/lib/capability-tools.mjs');
      for (const feature of registry.features) { await loadCapability(draft, feature.id); if (feature.routingReference && !names.has(feature.routingReference)) errors.push(`${feature.id}：路由文件不存在`); }
    } catch (e) { errors.push(e.message); }
    return { ok: !errors.length, errors, warnings };
  }
  return {
    state: () => serial(state),
    create: () => serial(async () => {
      try { await access(metaFile); return await state(); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      const entries = await files(engineRoot), baseHash = filesHash(entries);
      await rm(draft, { recursive: true, force: true });
      await rm(baseline, { recursive: true, force: true });
      await mkdir(draft, { recursive: true });
      await mkdir(baseline, { recursive: true });
      for (const f of entries) for (const root of [draft, baseline]) { const target = path.join(root, f.name); await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, f.data); }
      await saveMeta({ baseHash, revision: randomUUID(), hasBaseline: true }); return state();
    }),
    read: (name) => serial(async () => {
      const info = await state(); safe(name);
      const root = info.draft ? draft : engineRoot;
      const f = (await files(root)).find((f) => f.name === name); if (!f) reject('文件不存在', 404);
      const mime = ({ '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp' })[path.extname(name)];
      return { path: name, editable: editable(name), content: editable(name) ? f.data.toString() : null, image: mime ? `data:${mime};base64,${f.data.toString('base64')}` : null };
    }),
    write: (body) => serial(async () => {
      const m = await checkRevision(body.revision), target = safe(body.path);
      if (!editable(body.path) || typeof body.content !== 'string' || Buffer.byteLength(body.content) > 800000) reject('仅支持编辑小于 800KB 的文本文件');
      await files(draft); // Reject symlinks before any write.
      await mkdir(path.dirname(target), { recursive: true });
      try { await writeFile(target, body.content, { flag: body.createOnly === true ? 'wx' : 'w' }); }
      catch (error) { if (error.code === 'EEXIST') reject('文件已存在，请重新打开后重试', 409); throw error; }
      await saveMeta({ ...m, revision: randomUUID() }); return state();
    }),
    restore: (body) => serial(async () => {
      const m = await checkRevision(body.revision), target = safe(body.path);
      if (!editable(body.path)) reject('仅支持恢复文本文件');
      const current = (await files(draft)).find((f) => f.name === body.path);
      const original = (await baselineFiles(m)).find((f) => f.name === body.path);
      if (!current && !original) reject('文件不存在', 404);
      if (original) { await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, original.data); }
      else await rm(target, { force: true });
      await saveMeta({ ...m, revision: randomUUID() }); return state();
    }),
    remove: (body) => serial(async () => { const m = await checkRevision(body.revision); const target = safe(body.path); if (body.path === 'SKILL.md') reject('不能删除 SKILL.md'); await files(draft); await rm(target, { force: true }); await saveMeta({ ...m, revision: randomUUID() }); return state(); }),
    move: (body) => serial(async () => { const m = await checkRevision(body.revision); const from = safe(body.path), to = safe(body.to); if (body.path === 'SKILL.md' || !editable(body.to)) reject('文件不能重命名为该路径'); const entries = await files(draft); if (!entries.some((f) => f.name === body.path) || entries.some((f) => f.name === body.to)) reject('源文件不存在或目标已存在'); await mkdir(path.dirname(to), { recursive: true }); await rename(from, to); await saveMeta({ ...m, revision: randomUUID() }); return state(); }),
    review: (body) => serial(async () => { await checkRevision(body.revision); return { ...(await validate()), changes: await diff() }; }),
    discard: (body) => serial(async () => { await checkRevision(body.revision); await rm(metaFile, { force: true }); await rm(draft, { recursive: true, force: true }); await rm(baseline, { recursive: true, force: true }); return state(); }),
    apply: (body) => serial(async () => {
      const m = await checkRevision(body.revision);
      if (await hash(engineRoot) !== m.baseHash) reject('engine 已在其他位置修改，请丢弃草稿后重新编辑', 409);
      const result = await validate(); if (!result.ok) reject('校验失败：' + result.errors.join('\n'));
      const staged = engineRoot + '.apply-' + randomUUID(), backup = engineRoot + '.backup-' + randomUUID();
      let canRemoveBackup = false;
      try {
        await cp(engineRoot, staged, { recursive: true });
        for (const f of await files(staged)) await rm(path.join(staged, f.name));
        for (const f of await files(draft)) { const target = path.join(staged, f.name); await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, f.data); }
        if (await hash(engineRoot) !== m.baseHash) reject('engine 已变化，请重新编辑', 409);
        // No await between swaps: other requests cannot observe a partial tree.
        renameSync(engineRoot, backup);
        try { renameSync(staged, engineRoot); canRemoveBackup = true; } catch (e) { renameSync(backup, engineRoot); canRemoveBackup = true; throw e; }
        await rm(metaFile, { force: true }); await rm(draft, { recursive: true, force: true }); await rm(baseline, { recursive: true, force: true });
        return { ...(await state()), warnings: result.warnings };
      } finally { await rm(staged, { recursive: true, force: true }); if (canRemoveBackup) await rm(backup, { recursive: true, force: true }); }
    }),
  };
}
