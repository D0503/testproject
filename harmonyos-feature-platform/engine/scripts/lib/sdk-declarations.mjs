import { readdir } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';

export function sdkProfileErrors(profile) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return ['sdk 必须为对象'];
  const errors = [];
  if (!Array.isArray(profile.requiredDeclarationGlobs) || !profile.requiredDeclarationGlobs.length ||
      profile.requiredDeclarationGlobs.some(value => typeof value !== 'string' || !value.trim() ||
        isAbsolute(value) || value.includes('\\') || value.split('/').some(part => !part || part === '..' || part === '.')))
    errors.push('sdk.requiredDeclarationGlobs 必须为非空的 SDK 相对声明路径数组，支持 *、?、**，禁止路径越界');
  if (!Array.isArray(profile.requiredSymbols) || profile.requiredSymbols.some(value => typeof value !== 'string' || !value.trim()))
    errors.push('sdk.requiredSymbols 必须为符号字符串数组（可为空）');
  return errors;
}

// Expand SDK-relative paths without following symlinks or executing a shell.
// Reuse directory listings across overlapping patterns within one probe.
export async function sdkDeclarationFiles(root, patterns) {
  const listings = new Map(), found = new Set();
  const entries = directory => {
    if (!listings.has(directory)) listings.set(directory, readdir(directory, { withFileTypes: true }).catch(error => {
      if (['ENOENT', 'ENOTDIR'].includes(error.code)) return [];
      throw error;
    }));
    return listings.get(directory);
  };
  const matches = (name, pattern) => new RegExp('^' + [...pattern].map(character =>
    character === '*' ? '.*' : character === '?' ? '.' : character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('') + '$').test(name);
  async function visit(directory, parts, index) {
    if (parts[index] === '**') {
      if (index + 1 < parts.length) await visit(directory, parts, index + 1);
      for (const entry of await entries(directory)) {
        if (entry.isDirectory()) await visit(resolve(directory, entry.name), parts, index);
        else if (index === parts.length - 1 && entry.isFile()) found.add(resolve(directory, entry.name));
      }
      return;
    }
    for (const entry of await entries(directory)) {
      if (!matches(entry.name, parts[index])) continue;
      const file = resolve(directory, entry.name);
      if (index === parts.length - 1 && entry.isFile()) found.add(file);
      else if (index + 1 < parts.length && entry.isDirectory()) await visit(file, parts, index + 1);
    }
  }
  for (const pattern of patterns) await visit(resolve(root), pattern.split('/'), 0);
  return [...found].sort();
}
