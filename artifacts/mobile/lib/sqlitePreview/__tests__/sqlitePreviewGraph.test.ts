import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const appRoot = join(mobileRoot, 'sqlitePreview/app');

const FORBIDDEN = [
  'async-storage',
  'AsyncStorage',
  'AsyncKeyValueStorage',
  'storageLab',
  'productRehearsal',
  'lib/cloud/',
  'openingsCorpus.ts',
  'ExpoOpeningsSqlDatabase.ts',
  'activeLibraryStore',
  'GameLibraryStore',
  'PreferencesStore',
  'useTranslation',
  'defaultKeyValueStorage',
  '/artifacts/mobile/app/_layout',
  'anychess_openings_v1.db',
  'sessionAuthority',
  'sessionCatalog',
  'generationBackup',
];

function listFiles(dir: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) found.push(...listFiles(path));
    else if (/\.(ts|tsx|js)$/.test(name)) found.push(path);
  }
  return found;
}

function resolveSpecifier(fromFile: string, specifier: string): string | null {
  let base: string | null = null;
  if (specifier.startsWith('.')) base = resolve(dirname(fromFile), specifier);
  else if (specifier.startsWith('@/')) base = join(mobileRoot, specifier.slice(2));
  if (!base) return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function importSpecifiers(source: string): string[] {
  const specs: string[] = [];
  for (const line of source.split('\n')) {
    if (/^\s*import\s+type\s/.test(line) || /^\s*export\s+type\s/.test(line)) continue;
    for (const match of line.matchAll(/from\s+['"]([^'"]+)['"]/g)) specs.push(match[1]!);
    for (const match of line.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)) specs.push(match[1]!);
    for (const match of line.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) specs.push(match[1]!);
  }
  return specs;
}

function collect(starts: string[]): string[] {
  const seen = new Set<string>();
  const queue = [...starts];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const specifier of importSpecifiers(source)) {
      const next = resolveSpecifier(file, specifier);
      if (next) queue.push(next);
    }
  }
  return [...seen];
}

describe('SQLite preview transitive startup graph', () => {
  it('does not resolve historical storage, rehearsal, lab, router, or cloud modules', () => {
    const files = collect([join(mobileRoot, 'sqlitePreview/app/_layout.tsx'), ...listFiles(appRoot)]);
    assert.ok(files.some((file) => file.endsWith('sqlitePreview/app/_layout.tsx')));
    assert.ok(files.some((file) => file.endsWith('sqlitePreview/app/parties/index.tsx')));
    assert.ok(files.some((file) => file.endsWith('lib/sqlitePreview/guestAccess.ts')));
    assert.ok(files.some((file) => file.endsWith('lib/sqlitePreview/guestSpace.ts')));
    assert.ok(files.some((file) => file.endsWith('lib/sqlitePreview/guestLibrary.ts')));
    assert.ok(files.some((file) => file.endsWith('components/ChessBoard.tsx')));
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
