import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const entry = join(mobileRoot, 'sqlitePreview/entry.js');

const FORBIDDEN = [
  'async-storage',
  'AsyncStorage',
  'AsyncKeyValueStorage',
  'expo-router',
  'storageLab',
  'productRehearsal',
  'lib/cloud/',
  'openingsCorpus.ts',
  'ExpoOpeningsSqlDatabase.ts',
  'activeLibraryStore',
  'app/_layout',
  'sessionAuthority',
  'sessionCatalog',
  'generationBackup',
];

function resolveLocal(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), specifier);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, join(base, 'index.ts')]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function collect(start: string): string[] {
  const seen = new Set<string>();
  const queue = [start];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    const specs = [
      ...source.matchAll(/from\s+['"]([^'"]+)['"]/g),
      ...source.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g),
      ...source.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g),
    ].map((match) => match[1]);
    for (const specifier of specs) {
      const next = resolveLocal(file, specifier);
      if (next) queue.push(next);
    }
  }
  return [...seen];
}

describe('SQLite preview transitive startup graph', () => {
  it('does not resolve historical storage, rehearsal, lab, router, or cloud modules', () => {
    const files = collect(entry);
    assert.ok(files.some((file) => file.endsWith('sqlitePreview/entry.js')));
    assert.ok(files.some((file) => file.endsWith('lib/sqlitePreview/guestSpace.ts')));
    assert.ok(files.some((file) => file.endsWith('lib/sqlitePreview/guestLibrary.ts')));
    assert.ok(files.some((file) => file.endsWith('lib/openingsSqlite/ExpoSqlDatabase.ts')));
    assert.ok(files.some((file) => file.endsWith('lib/openingsSqlite/installOpeningsDdl.ts')));
    const blob = files.join('\n');
    for (const needle of FORBIDDEN) {
      assert.equal(blob.includes(needle), false, `${needle} resolved from sqlite preview startup`);
    }
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      assert.equal(source.includes('productRehearsalRuntime'), false, file);
      assert.equal(source.includes('@react-native-async-storage/async-storage'), false, file);
    }
  });
});
