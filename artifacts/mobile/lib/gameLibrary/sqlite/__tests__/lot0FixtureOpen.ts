/**
 * Open a delivered Lot 0 fixture on a fresh copy of its durable files.
 * The score opener keeps one path per owner and reopens that same file.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lab } from './lab02c.ts';
import { MemoryKeyValueStorage, type KeyValueStorage } from '../../../storage/KeyValueStorage.ts';
import { ExpoOpeningsSqlDatabase } from '../../../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import { NodeOpeningsSqlDatabase } from '../../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import {
  snapshotScoreForBackup,
  stageScoreRestore,
  commitScoreRestore,
} from '../../../openingScore/store.ts';

export const lot0FixtureRoot = join(dirname(fileURLToPath(import.meta.url)), 'fixtures/lot0');

export type Lot0Revision = 'vc10' | 'vc10-sealed' | 'vc11';

export type Lot0Manifest = {
  revision: string;
  sourceRevision: string;
  gitHead?: string;
  gitStatus?: string;
  generatorSha256?: string;
  command?: string;
  files: Record<string, string>;
  state: {
    restoreError: string | null;
    intentPresent: boolean;
    generation: string;
    gamesG7: number;
    gamesG8: number;
    sourceTitle: string;
    targetTitle: string;
    targetDigest: string;
    journalState: string | null;
    journalCursor: string | null;
    scoreEvents: number;
    status: {
      pending: boolean;
      id?: string;
      cursor?: number;
      phase?: string;
      source?: number;
      target?: number;
    };
  };
};

class AsyncLikeKeyValueStorage implements KeyValueStorage {
  private readonly inner = new MemoryKeyValueStorage();
  getItem(key: string) {
    return this.inner.getItem(key);
  }
  setItem(key: string, value: string) {
    return this.inner.setItem(key, value);
  }
  removeItem(key: string) {
    return this.inner.removeItem(key);
  }
  updateItem(key: string, update: (current: string | null) => string | null) {
    return this.inner.updateItem(key, update);
  }
  multiRemove(keys: string[]) {
    return this.inner.multiRemove(keys);
  }
  getAllKeys() {
    return this.inner.getAllKeys();
  }
}

export function sha256File(path: string) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function loadLot0Manifest(revision: Lot0Revision) {
  const dir = join(lot0FixtureRoot, revision);
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Lot0Manifest;
  for (const [name, expected] of Object.entries(manifest.files)) {
    assert.equal(sha256File(join(dir, name)), expected, revision + ' ' + name);
  }
  return { dir, manifest };
}

export async function openLot0Fixture(revision: Lot0Revision) {
  const { dir, manifest } = loadLot0Manifest(revision);
  const work = mkdtempSync(join(tmpdir(), 'lot0-' + revision + '-'));
  for (const name of ['corpus.db', 'score.db']) copyFileSync(join(dir, name), join(work, name));
  for (const extra of ['corpus.db-wal', 'corpus.db-shm', 'score.db-wal', 'score.db-shm']) {
    if (existsSync(join(dir, extra))) copyFileSync(join(dir, extra), join(work, extra));
  }
  const kvDump = JSON.parse(readFileSync(join(dir, 'kv.json'), 'utf8')) as Record<string, string>;
  const kv = new AsyncLikeKeyValueStorage();
  for (const [key, value] of Object.entries(kvDump)) await kv.setItem(key, value);
  const d = await lab(0, { path: join(work, 'corpus.db'), text: null });
  d.kv.locked = false;
  const scorePath = join(work, 'score.db');
  const original = ExpoOpeningsSqlDatabase.open;
  let opened: NodeOpeningsSqlDatabase | null = null;
  ExpoOpeningsSqlDatabase.open = (async () => {
    if (opened?.usable) return opened as unknown as ExpoOpeningsSqlDatabase;
    opened = NodeOpeningsSqlDatabase.open(scorePath);
    return opened as unknown as ExpoOpeningsSqlDatabase;
  }) as typeof ExpoOpeningsSqlDatabase.open;
  const port = Object.assign(d, {
    owner: 'guest' as const,
    kv,
    score: {
      snapshot: snapshotScoreForBackup,
      stage: stageScoreRestore,
      commit: commitScoreRestore,
    },
  });
  return {
    d,
    kv,
    port,
    manifest,
    work,
    scorePath,
    async closeScore() {
      if (opened?.usable) await opened.close();
    },
    restoreOpen() {
      ExpoOpeningsSqlDatabase.open = original;
    },
    async close() {
      ExpoOpeningsSqlDatabase.open = original;
      if (opened?.usable) await opened.close();
      if (d.db.usable) await d.db.close();
    },
  };
}
