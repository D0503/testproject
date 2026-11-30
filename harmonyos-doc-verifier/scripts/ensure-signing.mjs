#!/usr/bin/env node
// 真机签名自动保障：检查工程签名配置，缺失时调用 `devecocli signature generate` 自动生成。
//
// 边界：
// - 只通过官方 CLI 生成签名；不手写、不解析、不输出任何密钥或密码密文。
// - 不代为执行 `devecocli auth login`。登录需用户本人在浏览器完成，属于账号操作；
//   未登录时仅报告 login_required 与登录命令。
// - 不提供剥离功能。交付前按 validate-demo-source.mjs 的要求移除签名材料，另行处理。
//
// 用法：
//   node ensure-signing.mjs check  --project <工程绝对路径> [--product <name>]
//   node ensure-signing.mjs ensure --project <工程绝对路径> [--product <name>] [--force]
//
// check 只读，不修改任何文件；ensure 在签名缺失时生成签名并写入工程配置。

import { execFile } from "node:child_process"
import { readFile } from "node:fs/promises"
import { isAbsolute, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)
const BUILD_PROFILE = "build-profile.json5"
// devecocli 会在 stdout 追加版本提示行，解析输出前必须剔除。
const NOTICE_LINE = /^New (?:cli|docs) version\b.*$/gm

function parseArgs(argv) {
  const allowedValues = new Set(["project", "product"])
  const allowedFlags = new Set(["force"])
  const result = { product: "default" }
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token?.startsWith("--")) throw new Error(`未知参数: ${token}`)
    const key = token.slice(2)
    if (allowedFlags.has(key)) { result[key] = true; continue }
    if (!allowedValues.has(key)) throw new Error(`未知参数: ${token}`)
    const value = argv[index + 1]
    if (!value || value.startsWith("--")) throw new Error(`${token} 缺少值`)
    result[key] = value
    index += 1
  }
  if (!isAbsolute(result.project ?? "")) throw new Error("必须提供 --project <工程绝对路径>")
  if (!/^[\w.-]+$/.test(result.product)) throw new Error("--product 仅允许字母、数字、下划线、点和连字符")
  return result
}

// build-profile.json5 是 json5：允许注释、尾随逗号、单引号与无引号键名，且 devecocli 与 IDE
// 写出的风格不同。这里不假设格式，也不用 JSON.parse，而是做一次最小的结构扫描：
// 逐字符前进，跳过字符串与注释，只在它们之外识别括号与"键: 值"。
// 遇到标量值（字符串 / 数字 / true / false / null）的键时回调 onScalar(path, value)；
// 容器值（对象 / 数组）不回调，其内部成员随后各自回调。

export function scanJson5(content, onScalar) {
  const text = String(content ?? "")
  const path = []            // 从根到当前位置的键名路径；数组元素的位置记为 null
  let index = 0

  const readString = () => {
    const quote = text[index]
    index += 1
    let value = ""
    while (index < text.length && text[index] !== quote) {
      if (text[index] === "\\") { value += text[index + 1]; index += 2; continue }   // 保留被转义的字符本身
      value += text[index]
      index += 1
    }
    index += 1
    return value
  }
  const skipComment = () => {
    if (text[index + 1] === "/") { while (index < text.length && text[index] !== "\n") index += 1 }
    else { const end = text.indexOf("*/", index + 2); index = end < 0 ? text.length : end + 2 }
  }
  const skipSpaces = () => {
    for (;;) {
      while (index < text.length && /\s/.test(text[index])) index += 1
      if (text[index] === "/" && (text[index + 1] === "/" || text[index + 1] === "*")) { skipComment(); continue }
      return
    }
  }
  const BARE_WORD = /^[^\s,:;#/{}\[\]"']+/

  while (index < text.length) {
    const char = text[index]
    if (char === " " || char === "\t" || char === "\n" || char === "\r") { index += 1; continue }
    if (char === "/" && (text[index + 1] === "/" || text[index + 1] === "*")) { skipComment(); continue }
    if (char === "{" || char === "[") { path.push(null); index += 1; continue }
    if (char === "}" || char === "]") { path.pop(); index += 1; continue }
    if (char === "," || char === ";") { path[path.length - 1] = null; index += 1; continue }

    // 读取一个词（带引号字符串，或裸标识符 / 数字 / 字面量）
    let word
    let quoted = false
    if (char === '"' || char === "'") { word = readString(); quoted = true }
    else {
      const match = BARE_WORD.exec(text.slice(index, index + 200))
      if (!match) { index += 1; continue }
      word = match[0]
      index += word.length
    }
    skipSpaces()
    if (text[index] === ":") {                              // 这是一个键
      index += 1
      path[path.length - 1] = word
      skipSpaces()
      const valueChar = text[index]
      if (valueChar === "{" || valueChar === "[") continue  // 容器：其成员随后各自回调
      let value
      if (valueChar === '"' || valueChar === "'") value = readString()
      else {
        const raw = BARE_WORD.exec(text.slice(index, index + 200))?.[0] ?? ""
        index += raw.length
        value = /^(?:true|false|null)$/.test(raw) ? JSON.parse(raw) : /^-?\d/.test(raw) ? Number(raw) : raw
      }
      onScalar([...path], value)
      continue
    }
    // 不是键：数组中的标量元素或无关内容，仅占位
    path[path.length - 1] = null
    if (!quoted && word.length === 0) index += 1
  }
}

const SIGNING_MATERIAL_KEYS = ["certpath", "storeFile", "profile", "keyPassword", "storePassword"]

// 判定依据（路径形如 ["app","signingConfigs",<元素>,"material","storeFile"]）：
// - hasSigningMaterial：app.signingConfigs 的某个元素内存在任一签名材料字段；
// - referencedByProduct：app.products 中直接带有 signingConfig 字段的 product，及其指向的配置名。
// 按键名序列判断而不是写死路径长度，从而区分 product 的直接字段与嵌套在 buildOption 等块里的同名字段。
export function inspectSigningProfile(content) {
  let hasSigningMaterial = false
  const configNames = new Set()
  const products = []
  scanJson5(content, (path, value) => {
    if (path[0] !== "app") return
    if (path[1] === "signingConfigs") {
      if (path[3] === "name") configNames.add(String(value))
      else if (SIGNING_MATERIAL_KEYS.includes(path[path.length - 1])) hasSigningMaterial = true
      return
    }
    if (path[1] === "products" && path.length === 4) {       // ["app","products",<元素>,<直接字段>]
      // 同一个 product 对象的 path[2] 相同；遇到新的 name 即开始一个新的 product
      if (path[3] === "name") products.push({ name: String(value), signingConfig: null })
      else if (path[3] === "signingConfig" && products.length) {
        products[products.length - 1].signingConfig = value === null ? null : String(value)
      }
    }
  })
  const referencedByProduct = products
    .filter((item) => item.signingConfig !== null)
    .map((item) => ({ product: item.name, signingConfig: item.signingConfig }))
  return {
    hasSigningMaterial,
    referencedByProduct,
    // product 引用了一个不存在的 signingConfig 同样无法完成签名，需一并暴露
    danglingReferences: referencedByProduct.filter((item) => !configNames.has(item.signingConfig)),
    productNames: products.map((item) => item.name),
  }
}

function cleanStdout(stdout) {
  return String(stdout ?? "").replace(NOTICE_LINE, "").trim()
}

function maskSecrets(text) {
  // 防御性脱敏：若 CLI 输出意外包含本机路径或长十六进制串，不原样回显。
  return String(text ?? "")
    .replace(/\/(?:Users|home)\/[^\s'"]*/g, "<本机路径>")
    .replace(/\b[0-9a-fA-F]{32,}\b/g, "<已隐去>")
}

async function devecoInvocation() {
  if (process.platform !== "win32") return { command: "devecocli", prefix: [] }
  const { stdout } = await execFileAsync("where.exe", ["devecocli.cmd"], { windowsHide: true })
  const wrapper = stdout.split(/\r?\n/).map((item) => item.trim()).find((item) => item.toLowerCase().endsWith(".cmd"))
  if (!wrapper) throw new Error("无法安全定位 devecocli.cmd")
  const entry = resolve(join(wrapper, "..", "node_modules", "@deveco", "deveco-cli", "dist", "cli.js"))
  return { command: process.execPath, prefix: [entry] }
}

export async function readLoginStatus(options = {}) {
  const run = options.commandRunner ?? (async (args, cwd) => {
    const invocation = await devecoInvocation()
    const { stdout } = await execFileAsync(invocation.command, [...invocation.prefix, ...args], { cwd, windowsHide: true })
    return stdout
  })
  let stdout
  try { stdout = await run(["auth", "status"], options.cwd) } catch (error) { stdout = error?.stdout ?? "" }
  const output = cleanStdout(stdout)
  if (/not logged in/i.test(output)) return { loggedIn: false, user: null }
  const user = output.match(/current user\s*:\s*(.+)$/im)?.[1]?.trim() ?? null
  return { loggedIn: Boolean(user) || (output.length > 0 && !/not logged in/i.test(output)), user }
}

export async function ensureSigning({ project, product = "default", force = false, commandRunner, cwd }) {
  if (!isAbsolute(project ?? "")) throw new Error("必须提供工程绝对路径")
  const profilePath = join(resolve(project), BUILD_PROFILE)
  const run = commandRunner ?? (async (args, runCwd) => {
    const invocation = await devecoInvocation()
    const { stdout, stderr } = await execFileAsync(invocation.command, [...invocation.prefix, ...args], {
      cwd: runCwd, windowsHide: true, timeout: 180000, maxBuffer: 4 * 1024 * 1024,
    })
    return { stdout, stderr, combined: `${stdout ?? ""}\n${stderr ?? ""}` }
  })

  const before = inspectSigningProfile(await readFile(profilePath, "utf8"))
  const alreadySigned = before.hasSigningMaterial && before.referencedByProduct.some((item) => item.product === product)
  if (alreadySigned && !force) {
    return { status: "already_signed", action: "none", project: resolve(project), product, profile: before }
  }

  const login = await readLoginStatus({ commandRunner: async (args, runCwd) => (await run(args, runCwd)).combined, cwd: cwd ?? resolve(project) })
  if (!login.loggedIn) {
    return {
      status: "login_required",
      action: "none",
      project: resolve(project),
      product,
      profile: before,
      nextAction: "请用户在浏览器中完成华为开发者账号登录：devecocli auth login；登录后重新执行 ensure。",
    }
  }

  const args = ["signature", "generate", "--product", product]
  if (force) args.push("--force")
  let generation
  try { generation = { ok: true, ...(await run(args, cwd ?? resolve(project))) } } catch (error) {
    generation = { ok: false, stdout: error?.stdout ?? "", stderr: error?.stderr ?? "", combined: `${error?.stdout ?? ""}\n${error?.stderr ?? ""}\n${error?.message ?? ""}` }
  }

  let after
  try { after = inspectSigningProfile(await readFile(profilePath, "utf8")) } catch { after = before }
  const verified = after.hasSigningMaterial && after.referencedByProduct.some((item) => item.product === product)
  if (generation.ok && verified) {
    return { status: "signed", action: "signature generate", project: resolve(project), product, profile: after, user: login.user }
  }
  // 生成命令失败，或命令成功但配置未生效（例如 product 未引用 signingConfig）。
  return {
    status: "failed",
    action: "signature generate",
    project: resolve(project),
    product,
    profile: after,
    reason: generation.ok ? "命令已执行，但工程配置中未检测到可用的签名配置" : "devecocli signature generate 执行失败",
    output: maskSecrets(cleanStdout(generation.combined)).split(/\r?\n/).filter(Boolean).slice(-12),
    nextAction: "回退为提示用户手动配置：DevEco Studio 的 File > Project Structure > Signing Configs 勾选 Automatically generate signature；配置完成后重新执行 check。",
  }
}

async function main() {
  const [mode, ...rest] = process.argv.slice(2)
  if (mode !== "check" && mode !== "ensure") throw new Error("用法: node ensure-signing.mjs <check|ensure> --project <工程绝对路径> [--product <name>] [--force]")
  const args = parseArgs(rest)
  let result
  if (mode === "check") {
    const profile = inspectSigningProfile(await readFile(join(resolve(args.project), BUILD_PROFILE), "utf8"))
    const signed = profile.hasSigningMaterial && profile.referencedByProduct.some((item) => item.product === args.product)
    result = { status: signed ? "signed" : "missing", action: "none", project: resolve(args.project), product: args.product, profile }
  } else result = await ensureSigning(args)
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  if (["login_required", "failed"].includes(result.status)) process.exitCode = 3
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => { process.stderr.write(`${JSON.stringify({ status: "error", error: maskSecrets(error?.message ?? String(error)) })}\n`); process.exitCode = 2 })
}

export { BUILD_PROFILE }
