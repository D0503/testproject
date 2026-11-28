import path from 'node:path';
import { fileURLToPath } from 'node:url';
export function resolveRuntimePaths(platformRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')) {
  return {
    platformRoot,
    staticRoot: path.join(platformRoot, 'dist'),
    engineRoot: path.join(platformRoot, 'engine'),
    dataRoot: path.join(platformRoot, 'data'),
  };
}
