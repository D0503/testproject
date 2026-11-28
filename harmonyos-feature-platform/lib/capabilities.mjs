import { reviewDocuments } from '../engine/scripts/lib/review-scope.mjs';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

import { validVersion, supportedCapabilitySchema, packageFingerprint } from './capability-versions.mjs';

// Read on every request so registration changes do not require restarting the server.
export async function loadCapabilities(engineRoot) {
  const root = await realpath(engineRoot);
  async function readJSON(relativePath) {
    if (typeof relativePath !== 'string' || !relativePath) throw new Error('注册项缺少场景文件路径');
    const file = await realpath(path.resolve(root, relativePath));
    const relative = path.relative(root, file);
    if (relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) {
      throw new Error('能力文件必须位于特性工程目录内');
    }
    return JSON.parse(await readFile(file, 'utf8'));
  }
  const registry = await readJSON('capabilities/registry.json');
  if (!Array.isArray(registry.features)) throw new Error('能力注册表 features 必须为数组');
  const ids = new Set();
  const features = await Promise.all(
    registry.features.map(async (feature) => {
      if (!feature.id || !feature.displayName || ids.has(feature.id))
        throw new Error('能力注册项 ID 或名称无效，或 ID 重复');
      ids.add(feature.id);
      const packageVersion = feature.packageVersion || null,
        schemaVersion = feature.schemaVersion || supportedCapabilitySchema;
      if (packageVersion && !validVersion(packageVersion))
        throw new Error(`能力 ${feature.id} 的 packageVersion 必须为语义版本，例如 1.0.0`);
      if (schemaVersion !== supportedCapabilitySchema)
        throw new Error(`能力 ${feature.id} 的 schemaVersion 不兼容：${schemaVersion}`);
      const packageHash = await packageFingerprint(root, feature);
      const data = await readJSON(feature.scenarios);
      if (data.featureId !== feature.id || !Array.isArray(data.scenarios))
        throw new Error(`能力 ${feature.id} 的场景文件与注册项不匹配`);
      const sceneIds = new Set();
      const scenarios = data.scenarios.map((scene) => {
        if (!scene.id || sceneIds.has(scene.id)) throw new Error(`能力 ${feature.id} 的场景 ID 无效或重复`);
        sceneIds.add(scene.id);
        return {
          id: scene.id,
          name: scene.displayName || scene.title || scene.id,
          description: scene.description || '',
        };
      });
      return {
        packageVersion,
        schemaVersion,
        packageHash,
        versionLabel: packageVersion || '未声明版本',
        id: feature.id,
        name: feature.displayName,
        aliases: feature.aliases || [],
        status: feature.status || 'unknown',
        description: feature.description || '',
        scenarios,
        reviewDocuments: reviewDocuments(data),
      };
    }),
  );
  return { registryVersion: registry.registryVersion || null, features };
}
