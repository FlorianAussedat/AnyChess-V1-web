import '../../../storage/AsyncKeyValueStorage.ts';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { MemoryKeyValueStorage } from '../../../storage/KeyValueStorage.ts';
import { writeSharedDocument } from '../../../storage/sharedDocuments.ts';
import { StorageKeys } from '../../../storage/StorageKeys.ts';
import { CLOUD_ACTIVE_USER_KEY, CLOUD_SESSION_KEY } from '../../../cloud/syncableKeys.ts';
import { ExpoOpeningsSqlDatabase } from '../../../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import { recordWorkspace } from '../../../openingsSqlite/workspaceControl.ts';
import { createSqliteGameLibraryRepository } from '../createSqliteGameLibrary.ts';
import { migrateSynthetic, type Point } from '../migrationCoordinator.ts';
import { sourceKey } from '../migrationSource.ts';
import { synthGame } from './fixtures.ts';

export function library(n: number) {
  const folder = (id: string, parentId: string | null) => ({
    id,
    name: id,
    parentId,
    createdAt: 1,
    updatedAt: 2,
    extension: null,
  });
  return {
    version: 2,
    folders: [folder('child', 'root'), folder('root', null)],
    games: Array.from({ length: n }, (_, i) => ({
      ...synthGame(i < 2 ? 0 : i, {
        id: 'g' + i,
        folderId: 'child',
        variations: true,
        comments: true,
        annotations: [
          {
            kind: 'board',
            updatedAt: 1,
            payload: { arrows: ['Ge2e4'], squares: ['Re4'], comment: 'é♞' + i },
          },
        ],
      }),
      analysis: { hasBeenAnalyzed: true, analyzedAt: 2, profileId: 'fast' },
      extra: i % 2 ? null : { future: [1, 2] },
    })),
    syncDeletedIds: ['old', 'removed'],
    future: null,
  };
}
class Saturated extends MemoryKeyValueStorage {
  locked = false;
  writes = 0;
  unreadable = false;
  async getItem(k: string) {
    if (this.unreadable && k === sourceKey) throw Error('CursorWindow');
    return super.getItem(k);
  }
  async updateItem(k: string, fn: (v: string | null) => string | null) {
    if (this.locked) {
      this.writes++;
      throw Error('quota');
    }
    return super.updateItem(k, fn);
  }
  async inject(k: string, v: string) {
    await super.updateItem(k, () => v);
  }
}
export async function lab(
  n: number,
  opts: {
    path?: string;
    owner?: string;
    shared?: boolean;
    text?: string | null;
    /** Default true. Real Preview installs must pass false — no synthetic seal. */
    fixture?: boolean;
  } = {},
) {
  const path = opts.path ?? mkdtempSync(tmpdir() + '/library02c-') + '/corpus.db';
  const owner = opts.owner ?? 'guest',
    kv = new Saturated();
  const metrics = { sql: 0, peakFile: 0, journal: 0 };
  function sample() {
    metrics.peakFile = Math.max(metrics.peakFile, statSync(path).size);
    if (existsSync(path + '-journal'))
      metrics.journal = Math.max(metrics.journal, statSync(path + '-journal').size);
  }
  async function open() {
    const handle = new DatabaseSync(path);
    return ExpoOpeningsSqlDatabase.connect({
      async execAsync(q) {
        metrics.sql++;
        handle.exec(q);
      },
      async getFirstAsync<T>(q: string, p = []) {
        metrics.sql++;
        return (handle.prepare(q).get(...p) ?? null) as T;
      },
      async getAllAsync<T>(q: string, p = []) {
        metrics.sql++;
        return handle.prepare(q).all(...p) as T[];
      },
      async runAsync(q, p = []) {
        metrics.sql++;
        const params = Array.isArray(p) ? p : Object.values(p);
        handle.prepare(q).run(...params);
      },
      async closeAsync() {
        handle.close();
      },
    });
  }
  let db = await open();
  if (!opts.path) {
    await createSqliteGameLibraryRepository(db);
    await recordWorkspace(db, null, owner, null);
    if (opts.fixture !== false) {
      await db.run("INSERT INTO meta VALUES('fixture.02c','isolated')");
    }
  }
  await kv.setItem(StorageKeys.schemaVersion.key, '2');
  await kv.setItem(CLOUD_ACTIVE_USER_KEY, owner);
  if (owner !== 'guest')
    await kv.setItem(
      CLOUD_SESSION_KEY,
      JSON.stringify({
        user: { id: owner, email: 'fixture@example.invalid' },
        accessToken: 'offline',
      }),
    );
  const text = opts.text === undefined ? JSON.stringify(library(n)) : opts.text;
  if (text !== null) {
    if (opts.shared) await writeSharedDocument(kv, sourceKey, text);
    else await kv.setItem(sourceKey, text);
  }
  kv.locked = true;
  metrics.sql = 0;
  return {
    path,
    async reopen() { if (db.usable) await db.close(); return (db = await open()); },
    owner,
    kv,
    metrics,
    get db() {
      return db;
    },
    async run(hook?: (s: Point, c: number) => Promise<void>) {
      if (!db.usable) db = await open();
      return migrateSynthetic({
        owner,
        kv,
        db,
        reopen: async () => (db = await open()),
        point: async (s, c) => {
          sample();
          await hook?.(s, c);
        },
      });
    },
  };
}
