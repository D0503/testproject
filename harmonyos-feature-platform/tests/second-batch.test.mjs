import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { checkRuntime } from '../lib/preflight.mjs';
import { classified } from '../lib/errors.mjs';
import { createDeliveryPackage } from '../lib/delivery.mjs';
import { imageReferences, resolveReference, externalImage } from '../lib/report-images.mjs';
const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../engine');
function unpack(buffer) {
  const files = new Map();
  let offset = 0;
  while (buffer.readUInt32LE(offset) === 0x04034b50) {
    const size = buffer.readUInt32LE(offset + 18),
      length = buffer.readUInt16LE(offset + 26),
      extra = buffer.readUInt16LE(offset + 28),
      name = buffer.subarray(offset + 30, offset + 30 + length).toString(),
      start = offset + 30 + length + extra;
    files.set(name, buffer.subarray(start, start + size));
    offset = start + size;
  }
  assert.equal(buffer.readUInt32LE(offset), 0x02014b50);
  return files;
}
test('真实能力工程预检区分审查和开发，缺资料或 SDK 阻断，无认证调用', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'preflight-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const config = {
    engineRoot,
    dataRoot: root,
    resolveExecutable: async () => process.execPath,
    settings: { backend: 'OpenCode', model: 'test/model' },
    task: { mode: 'review', sourceType: 'none' },
  };
  const ok = await checkRuntime(config);
  assert.equal(ok.ok, true);
  assert.equal(ok.resolved.executable, process.execPath);
  assert.ok(ok.resolved.capabilities.features.length > 0, '预检返回已解析能力注册表供启动复用');
  assert.ok(!ok.checks.some((c) => c.name === 'DevEco SDK'));
  assert.ok(ok.checks.some((c) => c.name === '模型认证' && c.status === 'warning'));
  assert.equal(
    (
      await checkRuntime({
        ...config,
        task: { mode: 'review', sourceType: 'path', source: path.join(root, 'missing') },
      })
    ).ok,
    false,
  );
  assert.equal(
    (
      await checkRuntime({
        ...config,
        task: { mode: 'development' },
        settings: { backend: 'OpenCode', model: 'test/model', sdk: path.join(root, 'missing') },
      })
    ).ok,
    false,
  );
});
test('模型清单未列出所选模型只警告，名称格式错误仍阻止启动', {skip:process.platform==='win32'}, async t => {
  const root=await mkdtemp(path.join(os.tmpdir(),'preflight-model-list-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const cli=path.join(root,'opencode');
  await writeFile(cli,'#!/bin/sh\necho provider/listed\n',{mode:0o755});
  const config={engineRoot,dataRoot:root,resolveExecutable:async()=>cli,
    settings:{backend:'OpenCode'},task:{mode:'review',sourceType:'none',model:'provider/unlisted'}};
  const checked=await checkRuntime(config);
  assert.equal(checked.ok,true);
  assert.equal(checked.checks.find(item=>item.name==='本机模型清单').status,'warning');
  assert.match(checked.checks.find(item=>item.name==='执行模型').message,/provider\/unlisted/);
  const invalid=await checkRuntime({...config,task:{...config.task,model:'invalid'}});
  assert.equal(invalid.ok,false);
  assert.equal(invalid.checks.find(item=>item.name==='执行模型').status,'error');
});

test('错误分类为超时、认证、网络、契约、检查点和磁盘提供修复信息', () => {
  for (const [message, code] of [
    ["the message at position 82 with role 'assistant' must not be empty", 'session_history'],
    ['阶段执行超时', 'timeout'],
    ['401 unauthorized', 'authentication'],
    ['The API Key appears to be invalid or may have expired', 'authentication'],
    ['fetch failed', 'network'],
    ['failed to decode image: fixture.png', 'image_input'],
    ['报告契约校验失败', 'contract'],
    ['产物已变化', 'checkpoint'],
    ['ENOSPC', 'storage'],
  ]) {
    const value = classified(new Error(message));
    assert.equal(value.code, code);
    assert.ok(value.action);
  }
});
test('ZIP 交付含源码报告截图及清单，排除缓存签名认证与链接，图片引用可移植', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'delivery-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = path.join(root, 'Demo');
  await mkdir(project);
  await mkdir(path.join(project, 'build'));
  await writeFile(path.join(project, 'main.ets'), 'source');
  await writeFile(path.join(project, 'build/cache'), 'cache');
  await writeFile(path.join(project, 'key.p12'), 'secret');
  await writeFile(path.join(project, '.env'), 'token');
  await writeFile(path.join(project, 'build-profile.json5'), '{app:{products:[{name:"default",signingConfig:"default"}],signingConfigs:[{name:"default",material:{keyPassword:"SECRET"}}]},modules:[{name:"entry",srcPath:"entry"}]}');
  await symlink('/etc/passwd', path.join(project, 'link'));
  const screenshot = path.join(root, 'screen.png');
  await writeFile(screenshot, Buffer.from([137, 80, 78, 71]));
  const report = path.join(root, 'report.md');
  await writeFile(report, '# 报告\n![设备](<' + screenshot + '>)');
  const json = path.join(root, 'report.json');
  await writeFile(json, JSON.stringify({ image: screenshot }));
  const artifact = await createDeliveryPackage({
    task: { id: 'HE-test', name: 'test', mode: 'development', target: 'demo', delivery: root, resultProject: project },
    artifacts: [
      { path: report, format: 'md' },
      { path: json, format: 'json' },
    ],
  });
  const files = unpack(await readFile(artifact.path));
  assert.ok(files.has('demo/main.ets'));
  assert.ok(files.has('reports/report.md'));
  assert.ok(files.has('manifest.json'));
  assert.ok([...files.keys()].some((n) => n.startsWith('screenshots/')));
  assert.ok(![...files.keys()].some((n) => /cache|p12|\.env|link/.test(n)));
  assert.match(files.get('reports/report.md').toString(), /\.\.\/screenshots\//);
  const manifest = JSON.parse(files.get('manifest.json'));
  assert.equal(manifest.files.length, 5);
  const deliveredProfile=JSON.parse(files.get('demo/build-profile.json5').toString());
  assert.equal(deliveredProfile.modules[0].name,'entry');
  assert.equal(deliveredProfile.app.signingConfigs,undefined);
  assert.equal(deliveredProfile.app.products[0].signingConfig,undefined);
  assert.doesNotMatch(files.get('demo/build-profile.json5').toString(),/SECRET/);
  assert.match(await readFile(path.join(project,'build-profile.json5'),'utf8'),/SECRET/);
});
test('报告引用任务目录外图片时阻止交付，现有业务工程不被打包', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'delivery-scope-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const report = path.join(root, 'report.json');
  await writeFile(report, JSON.stringify({ image: '/etc/not-authorized.png' }));
  await assert.rejects(
    createDeliveryPackage({ task: { delivery: root }, artifacts: [{ path: report, format: 'json' }] }),
  );
  await writeFile(report, '{}');
  const artifact = await createDeliveryPackage({
    task: { delivery: root, mode: 'development', target: 'existing', project: '/etc' },
    artifacts: [{ path: report, format: 'json' }],
  });
  assert.ok(![...unpack(await readFile(artifact.path)).keys()].some((n) => n.startsWith('demo/')));
});
test('交付包完整收集 HTML、Markdown 与引用式图片，编码路径可移植且代码示例不变', async t => {
  const root=await mkdtemp(path.join(os.tmpdir(),'delivery-images-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(path.join(root,'feature'));
  await mkdir(path.join(root,'screenshots'));
  const image=path.join(root,'screenshots','截图 #1 %.png');
  const htmlImage=path.join(root,'screenshots','screen & one.gif');
  await writeFile(image,'PNG-BYTES'); await writeFile(htmlImage,'GIF-BYTES');
  const report=path.join(root,'feature','report.md');
  const ref='../screenshots/'+encodeURIComponent(path.basename(image));
  const source=`# 报告\n![设备](<${ref}> "保留标题")\n\n<img data-src="ignored.png" src='../screenshots/screen &amp; one.gif' width="240">\n\n![引用][shot]\n\n[shot]: <${ref}>\n\n![远程](https://example.test/a.png)\n\n\`![代码](<${ref}>)\`\n\n\`\`\`md\n![代码](<${ref}>)\n\`\`\`\n`;
  await writeFile(report,source);
  const json=path.join(root,'feature','report.json');
  await writeFile(json,JSON.stringify({image:ref}));
  const originalImages=imageReferences(source).filter(ref=>!externalImage(ref));
  assert.equal(originalImages.length,3);
  const artifact=await createDeliveryPackage({task:{delivery:root,mode:'review'},artifacts:[{path:report,format:'md'},{path:json,format:'json'}]});
  const files=unpack(await readFile(artifact.path));
  assert.equal([...files.keys()].filter(name=>name.startsWith('screenshots/')).length,2);
  const delivered=files.get('reports/feature/report.md').toString();
  const images=imageReferences(delivered).filter(ref=>!externalImage(ref));
  assert.equal(images.length,3);
  for(const ref of [...images,JSON.parse(files.get('reports/feature/report.json')).image]) {
    const file=resolveReference('/archive/reports/feature/report.md',ref);
    assert.ok(files.has(path.posix.relative('/archive',file)),ref);
  }
  assert.match(delivered,/width="240"/);
  assert.ok(delivered.includes('"保留标题"'));
  assert.ok(delivered.includes('![远程](https://example.test/a.png)'));
  assert.ok(delivered.includes(`\`![代码](<${ref}>)\``));
  assert.ok(delivered.includes(`\`\`\`md\n![代码](<${ref}>)\n\`\`\``));
  assert.equal(await readFile(report,'utf8'),source);
});

test('HTML 图片与编码路径打包同样拒绝越界、外部符号链接和缺失文件', async t => {
  const root=await mkdtemp(path.join(os.tmpdir(),'delivery-image-boundary-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const delivery=path.join(root,'delivery'); await mkdir(delivery);
  const report=path.join(delivery,'report.md');
  await writeFile(path.join(root,'outside.png'),'outside');
  await symlink(path.join(root,'outside.png'),path.join(delivery,'link.png'));
  for(const ref of ['%2e%2e/outside.png','link.png','missing.png']) {
    await writeFile(report,`<img src="${ref}">`);
    await assert.rejects(createDeliveryPackage({task:{delivery},artifacts:[{path:report,format:'md'}]}));
  }
});

test('JSON 告警内 GIF 链接不当作本地文件，正文原样保留，真实图片仍打包和改写', async t => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'delivery-json-warnings-')));
  t.after(() => rm(root, {recursive: true, force: true}));
  const image = path.join(root, '中文 截图.png'); await writeFile(image, 'PNG-BYTES');
  const warnings = ['图片未冻结: https://cdn.example.test/animation.gif?token=fixture；按用户偏好跳过 GIF 动图，未核验',
    '示例提及 missing.png', '图片缺失：另一个截图.jpg'];
  const payload = {sourceIntegrity: {warnings}, claim: './中文 截图.png', quote: '参见 https://example.test/example.png',
    screenshots: [{file: './中文 截图.png', description: warnings[0]}], image: pathToFileURL(image).href,
    evidence: [{source: './中文 截图.png', claim: warnings[1]}]};
  const report = path.join(root, 'report.json'); await writeFile(report, JSON.stringify(payload));
  const artifact = await createDeliveryPackage({task: {delivery: root}, artifacts: [{path: report, format: 'json'}]});
  const files = unpack(await readFile(artifact.path)), packaged = JSON.parse(files.get('reports/report.json'));
  assert.deepEqual(packaged.sourceIntegrity.warnings, warnings);
  assert.equal(packaged.claim, payload.claim);
  assert.equal(packaged.quote, payload.quote);
  assert.equal(packaged.screenshots[0].description, warnings[0]);
  assert.equal([...files.keys()].filter(name => name.startsWith('screenshots/')).length, 1);
  for (const reference of [packaged.image, packaged.screenshots[0].file, packaged.evidence[0].source])
    assert.ok(files.has(path.posix.relative('/archive', resolveReference('/archive/reports/report.json', reference))));
  assert.deepEqual(JSON.parse(await readFile(report, 'utf8')), payload);
  await writeFile(report, JSON.stringify({sourceIntegrity: {warnings}, screenshots: [{path: 'missing.png'}]}));
  await assert.rejects(createDeliveryPackage({task: {delivery: root}, artifacts: [{path: report, format: 'json'}]}), {code: 'ENOENT'});
});

test('复杂合法 Markdown 图片的嵌套标题、括号路径和引用均改写为可解析的包内文件', async t => {
  const root=await mkdtemp(path.join(os.tmpdir(),'delivery-parsed-images-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await writeFile(path.join(root,'screen.png'),'one');
  await writeFile(path.join(root,'screen(1).png'),'two');
  const report=path.join(root,'report.md');
  const source=[
    '# 报告', '![屏幕 [主界面]](screen.png)', '![括号路径](screen(1).png)',
    '![带 `代码` 的标题](screen.png)', '[![链接图片](screen.png)](https://example.test)',
    '> ![引用 [嵌套]][shot]', '>', '> [shot]: screen(1).png "引用标题"',
    '', '`![示例](missing.png)`', '```md', '![示例](missing.png)', '```', '',
  ].join('\n');
  await writeFile(report,source);
  const artifact=await createDeliveryPackage({task:{delivery:root,mode:'review'},artifacts:[{path:report,format:'md'}]});
  const files=unpack(await readFile(artifact.path)), delivered=files.get('reports/report.md').toString();
  const refs=imageReferences(delivered);
  assert.equal(refs.length,5);
  for(const ref of refs) assert.ok(files.has(path.posix.relative('/archive',resolveReference('/archive/reports/report.md',ref))),ref);
  assert.ok(delivered.includes('![屏幕 [主界面]]'));
  assert.ok(delivered.includes('![带 `代码` 的标题]'));
  assert.ok(delivered.includes('"引用标题"'));
  assert.ok(delivered.includes('`![示例](missing.png)`'));
  assert.ok(delivered.includes('```md\n![示例](missing.png)\n```'));
  assert.equal(await readFile(report,'utf8'),source);
});

test('产物下载名带任务名、日期与类型中文名，任务名经目录级清洗', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'download-name-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { createStore } = await import('../lib/store.mjs');
  const { createTasksService } = await import('../lib/services/tasks-service.mjs');
  const store = await createStore(root);
  const delivery = path.join(root, 'out');
  await mkdir(path.join(delivery, 'easygo-parallel'), { recursive: true });
  const md = path.join(delivery, 'easygo-parallel', 'review-report.md');
  await writeFile(md, '# 报告');
  const zip = path.join(delivery, 'delivery.zip');
  await writeFile(zip, 'zip');
  const now = new Date('2026-10-16T01:05:00Z').toISOString();
  await store.update((s) => {
    s.tasks.push({
      id: 'HE-name-test',
      name: '平行视界:文档/验证',
      mode: 'review',
      status: 'done',
      createdAt: now,
      delivery,
      deliveryLabel: '平行视界:文档/验证/2026-10-16_090504',
      artifacts: [
        { id: 'md1', name: 'review-report.md', path: md, type: 'review', format: 'md' },
        { id: 'zip1', name: 'delivery.zip', path: zip, type: '交付包', format: 'zip' },
      ],
    });
  });
  const tasks = createTasksService({
    store,
    executor: {},
    taskInput: async (input) => input,
  });
  const report = await tasks.artifact('HE-name-test', 'md1');
  assert.equal(report.downloadName, '平行视界_文档_验证-1016-审查报告.md');
  const pack = await tasks.artifact('HE-name-test', 'zip1');
  assert.equal(pack.downloadName, '平行视界_文档_验证-1016-交付包.zip');
});
