import JSON5 from 'json5';
import {createHash} from 'node:crypto';
import {readFile, readdir, lstat, writeFile, realpath} from 'node:fs/promises';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
const hash = value => createHash('sha256').update(value).digest('hex');
const ignored = new Set(['.git', '.hvigor', 'build', 'node_modules', 'oh_modules', '.idea']);
export function withoutSigning(profile) {
  const value = structuredClone(profile);
  if (value.app) {
    delete value.app.signingConfigs;
    for (const product of value.app.products || []) delete product.signingConfig;
  }
  return value;
}
export async function implementationSigningProfile(task) {
  const file=task.context?.implement?.signingBaselinePath;
  if (!file) return null;
  const resolved=await realpath(file);
  const content=await readFile(file,'utf8');
  const checkpoint=task.stages?.find(stage=>stage.id==='implement')?.outputs?.find(item=>item.path===resolved);
  if (!checkpoint || checkpoint.sha256!==hash(content)) throw new Error('实施完成时的构建配置快照已变化，请重新完成实施校验');
  const snapshot=JSON.parse(content);
  if (snapshot.project!==task.context.implement.project || typeof snapshot.content!=='string' || hash(snapshot.content)!==snapshot.sha256)
    throw new Error('实施构建配置快照不属于当前工程或内容无效');
  return snapshot.content;
}
export async function signingSnapshot(project) {
  const files = {};
  async function walk(directory) {
    for (const item of await readdir(directory, {withFileTypes:true})) {
      if (ignored.has(item.name)) continue;
      const file = path.join(directory, item.name), rel = path.relative(project, file);
      if (item.isSymbolicLink()) throw new Error('签名准备不接受工程中的符号链接：' + rel);
      if (item.isDirectory()) await walk(file);
      else if (item.isFile()) files[rel] = hash(await readFile(file));
    }
  }
  await walk(project);
  const profileContent = await readFile(path.join(project, 'build-profile.json5'), 'utf8');
  const profile = JSON5.parse(profileContent);
  if (profile.app?.signingConfigs?.some(config => config.material)) {
    // Only the non-signing structure is compared. Preserve the presence of
    // materials for legacy baseline guards, without copying their secrets.
    for (const config of profile.app.signingConfigs) if (config.material) config.material = {};
    return {project, files, profile, profileContent:JSON.stringify(profile)};
  }
  return {project, files, profile, profileContent};
}
export async function checkSigningChanges(before, project) {
  if (path.resolve(before.project) !== path.resolve(project)) throw new Error('签名准备工程已变化，请重新开始');
  const after = await signingSnapshot(project);
  const names = new Set([...Object.keys(before.files), ...Object.keys(after.files)]);
  for (const name of names) {
    if (name !== 'build-profile.json5' && before.files[name] !== after.files[name])
      throw new Error('签名配置期间存在非签名文件变化，请先完成实施校验：' + name);
  }
  if (!isDeepStrictEqual(withoutSigning(before.profile), withoutSigning(after.profile)))
    throw new Error('build-profile.json5 存在非签名配置变化，请先完成实施校验');
  return after;
}
// Keep the development baseline intact; record signing as a separate environment baseline.
export async function updateSigningBaselines(task, project, beforeProfile, {validateOnly = false} = {}) {
  const updates = [];
  const implementedProfile=await implementationSigningProfile(task);
  if (implementedProfile && !isDeepStrictEqual(withoutSigning(JSON5.parse(implementedProfile)),withoutSigning(JSON5.parse(beforeProfile))))
    throw new Error('实施完成后存在非签名构建配置变化，请重新完成实施校验');
  for (const file of new Set(Object.values(task.context?.implement?.baselines || {}))) {
    const resolved = await realpath(file);
    const content = await readFile(file, 'utf8');
    const baseline = JSON.parse(content);
    const checkpoint = task.stages?.find(stage => stage.id === 'implement')?.outputs?.find(item => item.path === resolved);
    if (checkpoint && checkpoint.sha256 !== hash(content))
      throw new Error('实施基线已变化，请先完成实施校验：' + file);
    if (path.resolve(baseline.projectRoot) !== path.resolve(project)) throw new Error('签名基线不属于当前工程');
    const previous = (baseline.environmentChanges || []).find(item => item.type === 'signing' && item.path === 'build-profile.json5');
    if (previous && !isDeepStrictEqual(withoutSigning(JSON5.parse(previous.beforeContent)), withoutSigning(JSON5.parse(beforeProfile))))
      throw new Error('已确认签名后存在非签名配置变化，请重新完成实施校验');
    const beforeContent = implementedProfile ?? previous?.beforeContent ?? beforeProfile;
    if (!implementedProfile && JSON5.parse(beforeContent).app?.signingConfigs?.some(item=>item.material))
      throw new Error('缺少实施完成时的构建配置快照，不能把已签名配置登记为签名前内容；请先校正签名环境基线');
    baseline.environmentChanges = [...(baseline.environmentChanges || []).filter(item => item.type !== 'signing'), {
      type:'signing', path:'build-profile.json5', confirmedAt:new Date().toISOString(),
      beforeContent,
      sha256:hash(await readFile(path.join(project, 'build-profile.json5'))),
    }];
    updates.push({file:resolved, baseline, beforeSha256:hash(content)});
  }
  if (!validateOnly) for (const {file, baseline} of updates) {
    await lstat(file);
    await writeFile(file, JSON.stringify(baseline, null, 2), {mode:0o600});
  }
  return updates.map(({file, baseline, beforeSha256}) => ({
    path:file, beforeSha256, sha256:hash(JSON.stringify(baseline, null, 2)),
  }));
}
