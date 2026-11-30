import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { chmod, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { loadCapability } from '../scripts/lib/capability-tools.mjs'
import { runStaticScenarioChecks } from '../scripts/lib/development-project.mjs'
import { deriveDevelopmentVerdict } from '../scripts/validate-development-report.mjs'

const run = promisify(execFile)
const source = fileURLToPath(new URL('..', import.meta.url))
const root = await mkdtemp(join(tmpdir(), 'harmony-onboard-eval-'))
const stage = join(root, 'skill')
const guide = 'https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/demo-guide'
const api = 'https://developer.huawei.com/consumer/cn/doc/harmonyos-references/demo-api'
const entry = 'https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/demo-start'
const unavailable = 'https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/demo-unavailable'
const quote = '轻碰事件需要在前台页面注册。'
const json = (value) => JSON.stringify(value, null, 2) + '\n'

try {
  await mkdir(stage)
  await cp(join(source, 'scripts'), join(stage, 'scripts'), { recursive: true })
  await cp(join(source, 'references'), join(stage, 'references'), { recursive: true })
  await mkdir(join(stage, 'capabilities'))
  await cp(join(source, 'capabilities', 'official-markdown-urls.json'), join(stage, 'capabilities', 'official-markdown-urls.json'))
  const registryPath = join(stage, 'capabilities', 'registry.json')
  const registry = { registryVersion: '1.0', features: [] }
  await writeFile(registryPath, json(registry))

  const fetchFixture = join(root, 'fetch-fixture.mjs')
  const pages = {
    'demo-guide.md': '# 指南\n\n' + quote + '\n\n[轻碰 API](' + api + ')\n[设备限制](' + unavailable + ')\n[外部页面](https://example.org/test)',
    'demo-start.md': '# 实践\n\n[轻碰 API](' + api + ')',
    'demo-api.md': '# 参考\n\n轻碰事件 API 说明和 SDK 声明。',
  }
  await writeFile(fetchFixture, 'const pages = ' + JSON.stringify(pages) + '\n' +
    'globalThis.fetch = async (url, options) => {\n' +
    '  if (options.body) throw Error("Unexpected HTML API request")\n' +
    '  const id = new URL(url).pathname.split("/").at(-1)\n' +
    '  return pages[id] ? new Response(pages[id], {headers:{"content-type":"text/markdown"}}) : new Response("missing",{status:404})\n' +
    '}\n')

  const fake = join(root, 'opencode-fixture.mjs')
  await writeFile(fake, '#!/usr/bin/env node\n' + [
    'import assert from "node:assert/strict"',
    'import { readFileSync } from "node:fs"',
    'const args = process.argv.slice(2)',
    'assert(args.includes("--pure") && args.includes("--file"))',
    'assert.equal(JSON.parse(process.env.OPENCODE_PERMISSION)["*"], "deny")',
    'assert.equal(JSON.parse(process.env.OPENCODE_CONFIG_CONTENT).agent[args[args.indexOf("--agent") + 1]].permission["*"], "deny")',
    'const {documents} = JSON.parse(readFileSync(args[args.indexOf("--file") + 1], "utf8"))',
    'const guide = documents.find(doc => doc.url.endsWith("/demo-guide"))',
    'const api = documents.find(doc => doc.url.endsWith("/demo-api"))',
    'assert(guide && api)',
    'const point = {id:"D01-01",title:"轻碰回调",execution:"single_page",criteriaTopics:["event"],variants:[{id:"normal",label:"前台页面",parameters:{}}]}',
    'const scenario = {id:"KPS-S001",displayName:"轻碰回调",route:"share-kit",intentPatterns:["轻碰回调"],targets:["on"],sources:[guide.id,api.id],criteriaSpec:{required:[{topic:"event",hint:"核对注册与回调",mustResolve:true}]},staticRules:[{id:"listener",kind:"require_any",patterns:["harmonyShare.on"],onMissing:"failed",message:"核对导入和注册时机"}],requiredChecks:["static","build","install","runtime"],expectedOutcomeTemplates:[{assertion:"观察事件回调",criteriaTopics:["event"]}],demoValidation:{layoutPolicy:"single_page_preferred",points:[point]}}',
    'const route = {id:"share-kit",displayName:"Share Kit",status:"ready",projectRequirements:{model:"stage",minCompileApi:20,minTargetApi:20},sdk:{requiredDeclarationGlobs:["**/@kit.ShareKit.d.ts"],requiredSymbols:["harmonyShare"]},supportedTargets:{harmonyShare:["on"]}}',
    'const response = {aliases:["轻碰测试"],documents:[{id:guide.id,role:"guide"},{id:api.id,role:"api"}],routes:[route],defaultRoute:route.id,scenarios:[scenario],basis:[{scenarioId:scenario.id,sourceId:guide.id,quote:' + JSON.stringify(quote) + '}],routing:"# Share Kit 路线",gaps:["设备限制页未取得"]}',
    'console.log(JSON.stringify({type:"text",part:{text:JSON.stringify(response)}}))',
  ].join('\n') + '\n')
  await chmod(fake, 0o755)

  const cli = join(stage, 'scripts', 'onboard-capability.mjs')
  const work = join(root, 'draft')
  const env = { ...process.env, NODE_OPTIONS: '--import=' + fetchFixture, OPENCODE_EXECUTABLE: fake }
  const call = async (...args) => JSON.parse((await run(process.execPath, [cli, ...args], { env })).stdout)
  const preview = await call('draft', '--name', '轻碰分享接入', '--id', 'fixture-share', '--goal', '验证轻碰回调',
    '--url', guide + '?foo=bar#top', '--url', entry, '--url', guide, '--out', work)
  assert.equal(preview.status, 'validated')
  assert.deepEqual(preview.documents.map(doc => doc.officialUrl), [guide, api])
  assert.equal(preview.scenarios[0].points[0].id, 'D01-01')
  assert.deepEqual(preview.fetchFailures.map(doc => doc.url), [unavailable])
  const exploration = JSON.parse(await readFile(join(work, 'exploration.json'), 'utf8'))
  assert.equal(exploration.attempts, 4)
  assert.equal(exploration.documents.find(doc => doc.url === api).parent, guide)
  assert.equal(await readFile(registryPath, 'utf8'), json(registry))
  assert.equal((await call('check', '--draft', work)).digest, preview.digest)

  const draftPath = join(work, 'draft.json')
  const original = await readFile(draftPath, 'utf8')
  const edited = JSON.parse(original)
  edited.basis[0].quote = '这条依据与官网原文不符'
  await writeFile(draftPath, json(edited))
  await assert.rejects(() => call('check', '--draft', work), /逐字命中/)
  const invalidRules = JSON.parse(original)
  invalidRules.scenarios.scenarios[0].staticRules[0].patterns = ['[']
  await writeFile(draftPath, json(invalidRules))
  await assert.rejects(() => call('check', '--draft', work), /无效的静态检查正则/)
  await writeFile(draftPath, original)
  const pagePath = join(work, 'pages', preview.documents[0].snapshotId + '.md')
  const unchanged = await readFile(pagePath, 'utf8')
  await writeFile(pagePath, unchanged + '\n已修改')
  await assert.rejects(() => call('check', '--draft', work), /快照哈希不符/)
  await writeFile(pagePath, unchanged)

  await writeFile(registryPath, json(registry) + '\n')
  await assert.rejects(() => call('apply', '--draft', work, '--digest', preview.digest), /已变化/)
  const revised = await call('check', '--draft', work)
  const applied = await call('apply', '--draft', work, '--digest', revised.digest)
  assert.equal(applied.featureId, 'fixture-share')
  const capability = await loadCapability(stage, '轻碰测试')
  assert.equal(capability.scenariosData.scenarios[0].id, 'KPS-S001')
  const realCheck = capability.scenariosData.scenarios[0].staticRules[0]
  const manual = { id: 'manual-check', kind: 'manual', result: 'not_run', message: '等待人工检查' }
  const notApplicable = { id: 'conditional', kind: 'conditional_require', when: 'featureFlag', patterns: ['callback'], onMissing: 'failed', message: '条件未命中' }
  const project = join(root, 'project')
  await mkdir(project)
  await writeFile(join(project, 'Index.ets'), 'harmonyShare.on()')
  const staticCheck = rules => runStaticScenarioChecks(project, { staticRules: rules }, {})
  assert.equal((await staticCheck([manual])).status, 'not_run')
  assert.equal((await staticCheck([notApplicable])).status, 'not_run')
  assert.equal((await staticCheck([realCheck, manual])).status, 'inconclusive')
  assert.equal((await staticCheck([realCheck, notApplicable])).status, 'passed')
  assert.equal((await staticCheck([{ ...realCheck, patterns: ['notPresent'] }, manual])).status, 'failed')
  assert.equal(deriveDevelopmentVerdict({ compatibility: { status: 'supported' },
    capabilityPackage: { requiredChecks: ['static', 'build'] },
    checks: { static: await staticCheck([manual]), build: { status: 'passed' } } }), 'blocked')
  const imported = spawnSync(process.execPath, ['--input-type=module', '-'], {
    cwd: stage, env, encoding: 'utf8',
    input: "import { prepareDraft } from './scripts/onboard-capability.mjs'; if (typeof prepareDraft === 'function') console.log('imported')",
  })
  assert.equal(imported.status, 0, imported.stderr)
  assert.equal(imported.stdout.trim(), 'imported')
  await assert.rejects(() => call('apply', '--draft', work, '--digest', revised.digest), /冲突/)
  console.log('ok - multi-entry exploration, generated draft, evidence and registration gates, installed capability loading')
} finally {
  await rm(root, { recursive: true, force: true })
}
