#!/usr/bin/env node
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { checkReviewReport } from './lib/review-report-check.mjs';

try {
  const args = process.argv.slice(2), options = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!['--manifest', '--report', '--records', '--groups', '--base', '--inventory', '--scope', '--preflight'].includes(args[i]) || !args[i + 1]) throw new Error('参数无效');
    options[args[i].slice(2)] = args[i + 1];
  }
  if ([options.manifest, options.report, options.records].filter(Boolean).length !== 1 || (options.report && options.base) || !!options.inventory !== !!options.scope)
    throw new Error('指定 --manifest、--report 或 --records 之一；完整报告不传 --base；--inventory 和 --scope 需一起提供');
  const root = await realpath(process.cwd());
  const readText = async file => {
    const resolved = await realpath(path.resolve(root, file));
    const relative = path.relative(root, resolved);
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error('自检文件超出任务工作区');
    if ((await stat(resolved)).size > 32 * 1024 * 1024) throw new Error('自检文件过大');
    return await readFile(resolved, 'utf8');
  };
  const readJSON = async file => JSON.parse(await readText(file));
  const input = { readJSON };
  for (const [key, file] of Object.entries(options)) input[key === 'groups' ? 'groupReview' : key] = key === 'records' ? await readText(file) : await readJSON(file);
  const { report, ...result } = await checkReviewReport(input);
  console.log(JSON.stringify(result, null, 2));
  if (!result.valid) process.exitCode = 1;
} catch (error) { console.log(JSON.stringify({ valid: false, errors: [error.message] })); process.exitCode = 1; }
