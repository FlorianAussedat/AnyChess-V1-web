/**
 * Automated inventory of private storage consumers reachable from SQLite Essai.
 * A consumer absent from the classification list fails this test.
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PRIVATE_CONSUMER_INVENTORY, PRIVATE_CONSUMER_PATHS } from '../privateConsumerInventory.ts';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');

const SIGNAL =
  /defaultKeyValueStorage|from ['"]@react-native-async-storage\/async-storage['"]|puzzleHistoryStorage|sharedReaderPosition|folderTreeExpanded|new \w+(?:Store|Storage|RecordsStore)\(|privateStoreFacade|captureOperationStorage|captureProductAsyncStorage|setActiveGameLibraryStore/;

const IMPORT =
  /from ['"]([^'"]+)['"]|import\(['"]([^'"]+)['"]\)|require\(['"]([^'"]+)['"]\)/g;

function walk(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      walk(path, out);
      continue;
    }
    if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx') || entry.name.endsWith('.js')) out.push(path);
  }
}

function resolveImport(from: string, spec: string): string | null {
  let next = spec;
  if (next.startsWith('@/')) next = next.slice(2);
  else if (!next.startsWith('.')) return null;
  const base = next.startsWith('.') ? resolve(dirname(from), next) : join(mobileRoot, next);
  const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, join(base, 'index.ts'), join(base, 'index.tsx'), join(base, 'index.js')];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function reachableFromSqliteRoutes(): string[] {
  const seeds: string[] = [];
  walk(join(mobileRoot, 'sqlitePreview/app'), seeds);
  const seen = new Set<string>();
  const queue = [...seeds];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(IMPORT)) {
      const spec = match[1] || match[2] || match[3];
      if (!spec) continue;
      const resolved = resolveImport(file, spec);
      if (!resolved || !resolved.startsWith(mobileRoot) || resolved.includes('/node_modules/') || resolved.includes('/__tests__/')) {
        continue;
      }
      queue.push(resolved);
    }
  }
  return [...seen];
}

describe('SQLite preview private consumer coverage', () => {
  it('lists every private storage consumer reachable from SQLite Essai routes', () => {
    const missing: string[] = [];
    for (const path of reachableFromSqliteRoutes()) {
      const rel = relative(mobileRoot, path).replaceAll('\\', '/');
      if (rel.includes('/__tests__/') || rel.startsWith('lib/storageLab/')) continue;
      const source = readFileSync(path, 'utf8');
      if (!SIGNAL.test(source)) continue;
      if (!PRIVATE_CONSUMER_PATHS.has(rel)) missing.push(rel);
    }
    missing.sort();
    assert.deepEqual(missing, [], `consommateurs privés non recensés:\n${missing.join('\n')}`);

    for (const row of PRIVATE_CONSUMER_INVENTORY) {
      assert.equal(existsSync(join(mobileRoot, row.path)), true, row.path);
      assert.ok(row.note.trim().length > 0, row.path);
    }

    const inventory = readFileSync(join(mobileRoot, 'lib/sqlitePreview/privateConsumerInventory.ts'), 'utf8');
    assert.match(inventory, /sharedReaderPosition/);
    assert.match(inventory, /PuzzleHistoryStorage/);
    assert.match(inventory, /folderTreeExpanded/);
    assert.match(inventory, /openingScore\/store/);
    assert.match(inventory, /MoveNamingRecords/);
  });

  it('refuses the historical store facade when SQLite Essai has no active session', async () => {
    const previous = process.env.ANYCHESS_VARIANT;
    process.env.ANYCHESS_VARIANT = 'sqlitepreview';
    try {
      const { resolvePrivateStore } = await import('../privateStoreRegistry.ts');
      const { activeScoreOwner } = await import('../../openingScore/store.ts');
      assert.throws(() => resolvePrivateStore({}, 'preferences'), /sqlitepreview_stale_session/);
      assert.throws(() => activeScoreOwner(), /sqlitepreview_stale_session/);
    } finally {
      if (previous == null) delete process.env.ANYCHESS_VARIANT;
      else process.env.ANYCHESS_VARIANT = previous;
    }
  });
});
