import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { resolve, relative, join, isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { signingIdentity, projectSigningIdentity } from './lib/signing-build.mjs';

const BUILD_STATE_SCHEMA = "1.0";

// 工具链标识：SDK 位置/版本、构建选项与本轮冻结目录；SDK 未知时返回 null，复用必须退化为重建。
export function toolchainIdentity({ product, buildMode, module, sdk, modules, frozenDirectory, signing }) {
  if (!sdk?.path) return null;
  return JSON.stringify({
    schemaVersion: BUILD_STATE_SCHEMA,
    signingFingerprint: signing?.fingerprint || null,
    studioPath: process.env.DEVECO_CLI_STUDIO_PATH || null,
    cltPath: process.env.DEVECO_CLI_CLT_PATH || null,
    product,
    buildMode,
    module: module ?? null,
    sdkPath: sdk.path,
    sdkApiVersion: sdk.apiVersion ?? null,
    modules: (modules ?? []).map((item) => item?.name ?? null).sort(),
    frozenDirectory: resolve(frozenDirectory),
  });
}

export async function readBuildState(file) {
  try {
    const state = JSON.parse(await readFile(file, "utf8"));
    if (state?.schemaVersion !== BUILD_STATE_SCHEMA || state.buildPassed !== true) return null;
    if (!/^[a-f0-9]{64}$/.test(String(state.fingerprint ?? ""))) return null;
    if (typeof state.logPath !== "string" || !isAbsolute(state.logPath)) return null;
    if (typeof state.logSha256 !== "string" || !/^[a-f0-9]{64}$/.test(state.logSha256)) return null;
    if (typeof state.builtAt !== "string" || typeof state.command !== "string") return null;
    return state;
  } catch {
    return null;
  }
}

export async function writeBuildState(file, state) {
  await writeFile(file, JSON.stringify({schemaVersion:BUILD_STATE_SCHEMA, buildPassed:true, builtAt:new Date().toISOString(), ...state},null,2)+"\n");
}

// 对工程全部输入做保守比较；忽略已知生成目录（依赖身份由锁文件等工程文件承载）。
export async function buildFingerprint(project, toolchainIdentity) {
  if (!toolchainIdentity)
    throw new Error("必须提供 SDK、工具链、构建选项及外部依赖/签名内容哈希组成的 toolchainIdentity");
  const hash = createHash("sha256").update(toolchainIdentity);
  const signing = await signingIdentity() || await projectSigningIdentity(project);
  hash.update(JSON.stringify({signing: signing?.fingerprint || null,
    studio: process.env.DEVECO_CLI_STUDIO_PATH || null, clt: process.env.DEVECO_CLI_CLT_PATH || null,
    buildEnvironment:process.env.HARMONY_BUILD_ENVIRONMENT || null}));
  const ignored = new Set([
    ".git",
    ".hvigor",
    "build",
    "ohos-feature-engineering",
    "node_modules",
    "oh_modules",
    ".cxx",
  ]);
  async function walk(directory) {
    for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      if (entry.isDirectory() && ignored.has(entry.name)) continue;
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`符号链接输入需先解析后再判断复用: ${path}`);
      if (entry.isDirectory()) await walk(path);
      else
        hash.update(
          JSON.stringify([
            relative(project, path),
            createHash("sha256")
              .update(await readFile(path))
              .digest("hex"),
          ]),
        );
    }
  }
  await walk(project);
  return hash.digest("hex");
}

export function decideBuild(current, previous, runtimeOnly) {
  return {
    rebuild: !(runtimeOnly && previous?.buildPassed === true && previous.fingerprint === current),
    fingerprint: current,
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [project, identity, previousPath, changeKind] = process.argv.slice(2);
  const fingerprint = await buildFingerprint(resolve(project), identity);
  const previous = previousPath && previousPath !== "-" ? JSON.parse(await readFile(previousPath, "utf8")) : null;
  console.log(JSON.stringify(decideBuild(fingerprint, previous, changeKind === "runtime"), null, 2));
}
