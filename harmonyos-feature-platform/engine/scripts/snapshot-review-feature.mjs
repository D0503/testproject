#!/usr/bin/env node
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadCapability } from './lib/capability-tools.mjs';
import { reviewDocuments } from './lib/review-scope.mjs';
import { snapshotOfficialUrl } from './snapshot-url.mjs';

export async function snapshotReviewFeature({ feature, sources, outputDirectory, skillRoot, fetcher }) {
  const capability = await loadCapability(skillRoot || resolve(dirname(fileURLToPath(import.meta.url)), '..'), feature);
  const available = reviewDocuments(capability.scenariosData);
  const selected = sources.map(id => available.find(item => item.id === id));
  if (!selected.length || selected.some(item => !item) || new Set(sources).size !== sources.length) throw new Error('请选择有效且不重复的审查文档');
  return snapshotOfficialUrl(selected[0].url, { additionalUrls: selected.slice(1).map(item => item.url), maxPages: selected.length, includeLinkedPages: false, outputDirectory, fetcher });
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = {};
  for (let i = 2; i < process.argv.length; i += 2) {
    if (!['--feature', '--sources', '--output-dir'].includes(process.argv[i]) || !process.argv[i + 1]) throw new Error('参数无效');
    args[process.argv[i].slice(2)] = process.argv[i + 1];
  }
  snapshotReviewFeature({ feature: args.feature, sources: (args.sources || '').split(',').filter(Boolean), outputDirectory: args['output-dir'] })
    .then(result => process.stdout.write(JSON.stringify({ outputDirectory: result.outputDirectory, documents: result.documents.length, failures: result.manifest.fetchFailures }) + '\n'))
    .catch(error => { process.stderr.write(error.message + '\n'); process.exitCode = 1; });
}
