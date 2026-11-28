import {taskDemos} from './demo-projects.mjs';
import JSON5 from 'json5';
import { readFile, writeFile, readdir, lstat, realpath, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { externalImage, resolveReference, imageReferences, rewriteImageReferences, mapJsonImageReferences } from './report-images.mjs';
const inside = (root, file) => {
  const r = path.relative(root, file);
  return r === '' || (r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r));
};
const excluded = (name) =>
  /^(node_modules|build|\.hvigor|\.git|\.idea|\.cache|coverage|logs?|temp|tmp|release)$/i.test(name) ||
  /^\.env(?:\.|$)/i.test(name) ||
  /\.(p12|pfx|p7b|cer|pem|key|keystore|jks|log|hap|har|app)$/i.test(name) ||
  /^(auth|credentials|secrets)(\.|$)/i.test(name);
function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function zip(entries) {
  const parts = [],
    central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const filename = Buffer.from(name),
      crc = crc32(data),
      head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x800, 6);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(filename.length, 26);
    parts.push(head, filename, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x800, 8);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(filename.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, filename);
    offset += head.length + filename.length + data.length;
  }
  const size = central.reduce((n, b) => n + b.length, 0),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}
export async function createDeliveryPackage({ task, artifacts }) {
  const root = await realpath(task.delivery),
    workspace = task.workspace ? await realpath(task.workspace) : root,
    entries = [],
    names = new Set(),
    references = new Set(),
    imageNames = new Map();
  let bytes = 0;
  async function add(file, name) {
    if (path.posix.isAbsolute(name) || name.split('/').some((part) => part === '..' || part === ''))
      throw new Error('交付归档路径无效');
    if (names.has(name)) return;
    const info = await lstat(file);
    if (info.isSymbolicLink() || !info.isFile()) throw new Error('交付文件必须为普通文件：' + name);
    const actual = await realpath(file);
    if (![root, workspace].some((r) => inside(r, actual))) throw new Error('交付引用超出任务目录：' + name);
    if (info.size > 64 * 1024 * 1024) throw new Error('交付单文件超过 64 MB');
    bytes += info.size;
    if (bytes > 128 * 1024 * 1024 || entries.length >= 5000) throw new Error('交付包超过 128 MB 或 5000 文件限制');
    let data = await readFile(actual);
    if (name.startsWith('demo/') && path.basename(name) === 'build-profile.json5') {
      const profile = JSON5.parse(data.toString('utf8'));
      if (profile.app) {
        delete profile.app.signingConfigs;
        for (const product of profile.app.products || []) delete product.signingConfig;
      }
      data = Buffer.from(JSON.stringify(profile, null, 2));
    }
    if (
      name.startsWith('demo/') &&
      /\.(json5?|ya?ml|properties)$/i.test(name) &&
      /signingConfigs|storePassword|keyPassword|privateKey|accessToken/i.test(data.toString('utf8'))
    )
      return;
    names.add(name);
    entries.push({ name, data });
    return data;
  }
  artifacts = await Promise.all(artifacts.map(async (a) => ({ ...a, path: await realpath(a.path) })));
  for (const a of artifacts) {
    const name = 'reports/' + path.relative(root, a.path).split(path.sep).join('/');
    const data = await add(a.path, name);
    if (!data) continue;
    const text = data.toString('utf8');
    if (a.format === 'json') {
      mapJsonImageReferences(JSON.parse(text), value => {
        references.add(resolveReference(a.path, value));
        return value;
      });
    } else if (a.format === 'md')
      for (const value of imageReferences(text))
        if (!externalImage(value)) references.add(resolveReference(a.path, value));
  }
  for (const file of references) {
    const name =
      'screenshots/' + createHash('sha256').update(file).digest('hex').slice(0, 12) + '-' + path.basename(file);
    await add(file, name);
    imageNames.set(file, name);
  }
  for (const entry of entries.filter((e) => e.name.startsWith('reports/') && e.name.endsWith('.json'))) {
    const artifact = artifacts.find(
      (a) => 'reports/' + path.relative(root, a.path).split(path.sep).join('/') === entry.name,
    );
    const rewrite = (value) => {
      let file;
      try { file = resolveReference(artifact.path, value); } catch { return value; }
      const name = imageNames.get(file);
      return name ? encodeURI(path.posix.relative(path.posix.dirname(entry.name), name)).replace(/[?#]/g, encodeURIComponent) : value;
    };
    entry.data = Buffer.from(JSON.stringify(mapJsonImageReferences(JSON.parse(entry.data), rewrite), null, 2));
  }
  for (const entry of entries.filter((e) => e.name.startsWith('reports/') && e.name.endsWith('.md'))) {
    let text = entry.data.toString('utf8');
    const artifact = artifacts.find(
      (a) => 'reports/' + path.relative(root, a.path).split(path.sep).join('/') === entry.name,
    );
    text = rewriteImageReferences(text, value => {
      let file;
      try { file = resolveReference(artifact.path, value); } catch { return null; }
      const name = imageNames.get(file);
      return name ? encodeURI(path.posix.relative(path.posix.dirname(entry.name), name)).replace(/[?#]/g, encodeURIComponent) : null;
    });
    entry.data = Buffer.from(text);
  }
  if (task.mode === 'development' && task.target === 'demo') {
    const demos = taskDemos(task);
    if (!demos.length) throw new Error('Demo 缺少工程目录');
    for (const demo of demos) {
      const project = await realpath(demo.project);
      const prefix = demos.length > 1 ? 'demo/' + demo.demoId + '/' : 'demo/';
      if (!inside(root, project) || project === root) throw new Error('Demo 源码不在独立交付子目录');
      async function walk(dir) {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          if (excluded(entry.name) || entry.isSymbolicLink()) continue;
          const file = path.join(dir, entry.name);
          if (entry.isDirectory()) await walk(file);
          else if (entry.isFile()) await add(file, prefix + path.relative(project, file).split(path.sep).join('/'));
        }
      }
      await walk(project);
      if (!entries.some((e) => e.name.startsWith(prefix))) throw new Error('Demo 源码为空：' + demo.demoId);
    }
  }
  // Validate destinations against actual ZIP entries before declaring delivery
  // complete, rather than merely checking that screenshot bytes were copied.
  const archiveRoot = path.join(root, '.archive-check');
  for (const artifact of artifacts.filter(item => item.format === 'md')) {
    const name = 'reports/' + path.relative(root, artifact.path).split(path.sep).join('/');
    const entry = entries.find(item => item.name === name);
    for (const ref of imageReferences(entry.data.toString('utf8'))) {
      if (externalImage(ref)) continue;
      const target = resolveReference(path.join(archiveRoot, name), ref);
      const portable = path.relative(archiveRoot,target).split(path.sep).join('/');
      if (!inside(archiveRoot,target) || !names.has(portable))
        throw new Error('交付报告图片引用未能映射到包内文件：' + ref);
    }
  }
  const manifest = {
    ...(task.context?.implement?.demos ? {demos:taskDemos(task).map(({demoId,scenarioIds,reason}) => ({demoId,scenarioIds,reason,source:'demo/' + demoId + '/'}))} : {}),
    executionConfig: task.executionConfig || null,
    agentBinding: task.agentBinding || null,
    capabilityBinding: task.capabilityBinding || null,
    taskId: task.id,
    name: task.name,
    mode: task.mode,
    createdAt: new Date().toISOString(),
    excluded:
      '构建缓存、签名证书和私钥、含签名或认证配置的文件、临时日志、符号链接、HAP/HAR；被排除的配置需在本机重新创建',
    sourceScope: task.target === 'existing' ? '保留现有工程，仅交付报告与截图' : 'Demo 源码、报告与引用截图',
    files: entries.map((e) => ({
      path: e.name,
      size: e.data.length,
      sha256: createHash('sha256').update(e.data).digest('hex'),
    })),
  };
  entries.push({ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2)) });
  const file = path.join(root, 'delivery.zip'),
    temporary = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, zip(entries), { flag: 'wx', mode: 0o600 });
    await rename(temporary, file);
  } finally {
    await unlink(temporary).catch(() => {});
  }
  return { id: randomUUID(), name: 'delivery.zip', path: file, type: '交付包', format: 'zip' };
}
