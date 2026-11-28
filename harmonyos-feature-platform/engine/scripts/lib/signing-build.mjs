import JSON5 from 'json5';
import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
// Before device confirmation, fingerprint the signature already used by the project.
export async function projectSigningIdentity(project) {
  const source = resolve(project, 'build-profile.json5');
  let content;
  try {content = await readFile(source,'utf8');}
  catch (error) {if (error.code === 'ENOENT') return null; throw error;}
  const name = JSON5.parse(content).app?.products?.[0]?.signingConfig;
  return name ? inspectSigning(source,name) : null;
}
export async function inspectSigning(source, name) {
  const bytes = await readFile(source);
  const profile = JSON5.parse(bytes.toString('utf8'));
  const matches = profile.app?.signingConfigs?.filter(item => item?.name === name) || [];
  if (matches.length > 1) throw new Error('工程内存在重复签名名称，请在 DevEco Studio 中修正签名配置');
  const config = matches[0];
  if (!config?.material) throw new Error('签名名称不存在或缺少 material');
  const signing = structuredClone(config);
  const hashes = {};
  for (const key of ['certpath', 'storeFile', 'profile']) {
    const file = signing.material[key];
    if (typeof file !== 'string' || !file) throw new Error('签名材料缺少 ' + key);
    const absolute = resolve(dirname(source), file);
    signing.material[key] = absolute;
    hashes[key] = digest(await readFile(absolute));
  }
  return { signing, fingerprint: digest(JSON.stringify({source: digest(bytes), name, hashes})), certificateFingerprint: hashes.certpath };
}

export async function signingIdentity(manifest = process.env.HARMONY_SIGNING_MANIFEST, project) {
  if (!manifest && project && process.env.HARMONY_SIGNING_MANIFESTS) {
    const manifests = JSON.parse(process.env.HARMONY_SIGNING_MANIFESTS);
    manifest = manifests[await realpath(project)];
  }
  if (!manifest) return null;
  const saved = JSON.parse(await readFile(manifest, 'utf8'));
  if (!saved.direct) throw new Error('旧签名准备已失效，请在原工程重新配置并确认签名');
  const current = await inspectSigning(saved.source, saved.name);
  if (current.fingerprint !== saved.fingerprint) throw new Error('签名配置或材料已变化，请在验证设置中重新确认');
  return { ...current, product: saved.product || null };
}

// Direct builds must use the exact project configuration confirmed by the user.
export async function assertProjectSigning(project, selection, identity) {
  if (identity.product && identity.product !== selection.product) throw new Error('构建目标与已确认签名的 product 不一致，请重新确认验证设置');
  const source = resolve(project, 'build-profile.json5');
  const current = await inspectSigning(source, identity.signing.name);
  if (current.fingerprint !== identity.fingerprint) throw new Error('原工程签名与已确认配置不一致，请重新完成验证设置');
  const profile = JSON5.parse(await readFile(source, 'utf8'));
  const product = profile.app?.products?.find(item => item.name === selection.product);
  if (!product || product.signingConfig !== identity.signing.name) throw new Error('目标 product 未引用已确认签名');
}
