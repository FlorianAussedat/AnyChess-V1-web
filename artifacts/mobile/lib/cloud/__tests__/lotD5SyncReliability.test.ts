/**
 * SYN-01..08 — document sync stays usable and error causes stay distinct.
 */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, it, type TestContext } from 'node:test';
import { CloudSyncEngine } from '../CloudSyncEngine.ts';
import { MemoryCloudAuth, MemoryCloudRemote } from '../MemoryCloud.ts';
import { SupabaseCloudRemote, type SupabaseCloudAuth } from '../SupabaseCloud.ts';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { setCloudTransferReadersForTests } from '../syncTransport.ts';
import { ExpoOpeningsSqlDatabase } from '../../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import { readBackupIndex } from '../backupIndex.ts';
import type { CloudDocument, CloudRemote } from '../types.ts';

const env = { ...process.env };
const oldFetch = globalThis.fetch;
const engines = new Set<CloudSyncEngine>();

function stubScoreStore(t: TestContext) {
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () => {
    const db = new DatabaseSync(':memory:');
    return {
      usable: true,
      async exec(sql: string) { db.exec(sql); },
      async run(sql: string, params: [] = []) { db.prepare(sql).run(...params); },
      async getAll(sql: string, params: [] = []) { return db.prepare(sql).all(...params); },
      async getFirst(sql: string, params: [] = []) { return db.prepare(sql).get(...params) ?? null; },
      async withTransaction(operation: (tx: unknown) => Promise<unknown>) {
        db.exec('BEGIN');
        try {
          const result = await operation(this);
          db.exec('COMMIT');
          return result;
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      },
      async close() {},
    };
  });
}

beforeEach(() => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'public-fixture';
  setCloudTransferReadersForTests({ transport: async () => 'wifi' });
});

afterEach(() => {
  for (const engine of engines) engine.dispose();
  engines.clear();
  globalThis.fetch = oldFetch;
  setCloudTransferReadersForTests({ transport: null });
  for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
  Object.assign(process.env, env);
});

const remoteAuth = {
  token: () => 'fixture-jwt',
  refreshSession: async () => false,
} as unknown as SupabaseCloudAuth;

async function signedEngine(remote: CloudRemote, storage = new MemoryKeyValueStorage(), owner = 'owner') {
  const auth = new MemoryCloudAuth();
  auth.seed('demo@example.com', 'secret1', owner);
  const engine = new CloudSyncEngine(storage, auth, remote);
  engines.add(engine);
  await engine.signIn('demo@example.com', 'secret1');
  return { engine, storage };
}

const study = JSON.stringify({
  version: 2,
  folders: [],
  files: [{ id: 'study', folderId: 'unfiled', filename: 'study.pgn', pgnText: '1. e4 *' }],
});

it('SYN-01 keeps document sync successful when score RPCs are absent', async (t) => {
  stubScoreStore(t);
  const rows = new Map<string, Record<string, unknown>>();
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.includes('/rpc/')) {
      return Response.json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 });
    }
    if ((init?.method ?? 'GET') === 'GET') return Response.json([...rows.values()]);
    const data = JSON.parse(String(init?.body)) as Record<string, unknown>;
    rows.set(String(data.doc_key), data);
    return Response.json([data]);
  };
  const { engine, storage } = await signedEngine(new SupabaseCloudRemote(remoteAuth));
  await storage.setItem(StorageKeys.repertoires.key, study);
  await engine.sync();
  const state = engine.getState();
  assert.equal(state.status, 'synced');
  assert.equal(state.lastError, null);
  assert.equal(state.scoreSchemaPending, true);
  assert.equal(state.scoreStoreUnavailable, false);
  assert.equal([...rows.values()].some((row) => row.doc_key === StorageKeys.repertoires.key), true);
});

it('SYN-01b keeps document sync successful when the local score journal cannot open', async (t) => {
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () => {
    throw new Error('score journal unavailable');
  });
  const rows = new Map<string, Record<string, unknown>>();
  globalThis.fetch = async (input, init) => {
    if ((init?.method ?? 'GET') === 'GET') return Response.json([...rows.values()]);
    const data = JSON.parse(String(init?.body)) as Record<string, unknown>;
    rows.set(String(data.doc_key), data);
    return Response.json([data]);
  };
  const { engine, storage } = await signedEngine(new SupabaseCloudRemote(remoteAuth), new MemoryKeyValueStorage(), 'owner-journal-down');
  await storage.setItem(StorageKeys.repertoires.key, study);
  await engine.sync();
  const state = engine.getState();
  assert.equal(state.status, 'synced');
  assert.equal(state.scoreSchemaPending, false);
  assert.equal(state.scoreStoreUnavailable, true);
  assert.equal([...rows.values()].some((row) => row.doc_key === StorageKeys.repertoires.key), true);
  assert.match((await storage.getItem(StorageKeys.repertoires.key)) ?? '', /study/);
});

it('SYN-02 classifies a missing document table as a schema error', async () => {
  globalThis.fetch = async () =>
    Response.json({ code: 'PGRST205', message: 'Could not find the table user_documents' }, { status: 404 });
  const { engine, storage } = await signedEngine(new SupabaseCloudRemote(remoteAuth));
  await storage.setItem(StorageKeys.repertoires.key, study);
  await engine.sync();
  assert.equal(engine.getState().lastError, 'schema_missing');
  assert.notEqual(engine.getState().lastError, 'local_storage');
  assert.match((await storage.getItem(StorageKeys.repertoires.key)) ?? '', /study/);
});

it('SYN-03 classifies HTTP 401 as an authentication error', async () => {
  globalThis.fetch = async () => Response.json({ message: 'JWT expired' }, { status: 401 });
  const { engine, storage } = await signedEngine(new SupabaseCloudRemote(remoteAuth));
  await storage.setItem(StorageKeys.repertoires.key, study);
  await engine.sync();
  assert.equal(engine.getState().lastError, 'session_expired');
  assert.match((await storage.getItem(StorageKeys.repertoires.key)) ?? '', /study/);
});

it('SYN-04 classifies an interrupted network as offline', async () => {
  const remote: CloudRemote = {
    async listDocuments() { throw new Error('network interrupted'); },
    async upsertDocument() { throw new Error('network interrupted'); },
  };
  const { engine, storage } = await signedEngine(remote);
  await storage.setItem(StorageKeys.repertoires.key, study);
  await engine.sync();
  assert.equal(engine.getState().status, 'offline');
  assert.equal(engine.getState().lastError, 'sync_failed');
  assert.match((await storage.getItem(StorageKeys.repertoires.key)) ?? '', /study/);
});

it('SYN-05 reports local quota when the preventive backup hits SQLITE_FULL', async () => {
  class QuotaStorage extends MemoryKeyValueStorage {
    failBackup = false;
    override async setItem(key: string, value: string) {
      if (this.failBackup && key.startsWith('anychess.cloud.backup.')) {
        throw new Error('SQLITE_FULL');
      }
      return super.setItem(key, value);
    }
    override async updateItem(key: string, update: (current: string | null) => string | null, origin?: string) {
      if (this.failBackup && key.startsWith('anychess.cloud.backup.')) {
        throw new Error('SQLITE_FULL');
      }
      return super.updateItem!(key, update);
    }
  }
  const remote = new MemoryCloudRemote();
  await remote.upsertDocument('owner', {
    docKey: StorageKeys.repertoires.key,
    payload: study.replace('e4', 'd4'),
    updatedAt: '2026-01-01',
    deletedAt: null,
    revision: 1,
  });
  const storage = new QuotaStorage();
  const { engine } = await signedEngine(remote, storage);
  await storage.setItem(StorageKeys.repertoires.key, study);
  storage.failBackup = true;
  await engine.sync();
  assert.equal(engine.getState().lastError, 'local_quota');
  assert.match((await storage.getItem(StorageKeys.repertoires.key)) ?? '', /e4/);
  assert.match(remote.peek('owner', StorageKeys.repertoires.key)?.payload ?? '', /d4/);
});

it('SYN-06 preserves the local document when applying a remote change hits SQLITE_FULL', async () => {
  class ApplyQuota extends MemoryKeyValueStorage {
    failApply = false;
    override async setItem(key: string, value: string) {
      if (this.failApply && key === StorageKeys.repertoires.key) throw new Error('SQLITE_FULL');
      return super.setItem(key, value);
    }
    override async updateItem(key: string, update: (current: string | null) => string | null, origin?: string) {
      if (this.failApply && key === StorageKeys.repertoires.key && origin === 'cloud') {
        throw new Error('SQLITE_FULL');
      }
      return super.updateItem!(key, update);
    }
  }
  const remote = new MemoryCloudRemote();
  const remoteDoc = study.replace('study', 'remote');
  await remote.upsertDocument('owner', {
    docKey: StorageKeys.repertoires.key,
    payload: remoteDoc,
    updatedAt: '2026-01-02',
    deletedAt: null,
    revision: 1,
  } satisfies CloudDocument);
  const storage = new ApplyQuota();
  const { engine } = await signedEngine(remote, storage);
  const local = study;
  await storage.setItem(StorageKeys.repertoires.key, local);
  storage.failApply = true;
  await engine.sync();
  assert.equal(engine.getState().lastError, 'local_quota');
  assert.equal(await storage.getItem(StorageKeys.repertoires.key), local);
});

it('SYN-07 distinguishes local quota from missing score RPCs', async (t) => {
  stubScoreStore(t);
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.includes('/rpc/')) {
      return Response.json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 });
    }
    if ((init?.method ?? 'GET') === 'GET') return Response.json([]);
    return Response.json([JSON.parse(String(init?.body))]);
  };
  class QuotaStorage extends MemoryKeyValueStorage {
    failBackup = false;
    override async setItem(key: string, value: string) {
      if (this.failBackup && key.startsWith('anychess.cloud.backup.')) throw new Error('SQLITE_FULL');
      return super.setItem(key, value);
    }
    override async updateItem(key: string, update: (current: string | null) => string | null, origin?: string) {
      if (this.failBackup && key.startsWith('anychess.cloud.backup.')) throw new Error('SQLITE_FULL');
      return super.updateItem!(key, update);
    }
  }
  const storage = new QuotaStorage();
  const { engine } = await signedEngine(new SupabaseCloudRemote(remoteAuth), storage);
  // Remote differs only after a successful list; seed a remote row through fetch map.
  const rows: Record<string, unknown>[] = [{
    user_id: 'owner',
    doc_key: StorageKeys.repertoires.key,
    payload: study.replace('e4', 'd4'),
    updated_at: '2026-01-01',
    deleted_at: null,
    revision: 1,
  }];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.includes('/rpc/')) {
      return Response.json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 });
    }
    if ((init?.method ?? 'GET') === 'GET') return Response.json(rows);
    const data = JSON.parse(String(init?.body)) as Record<string, unknown>;
    rows.push(data);
    return Response.json([data]);
  };
  await storage.setItem(StorageKeys.repertoires.key, study);
  storage.failBackup = true;
  await engine.sync();
  assert.equal(engine.getState().lastError, 'local_quota');
  assert.equal(engine.getState().scoreSchemaPending, false);
  assert.match((await storage.getItem(StorageKeys.repertoires.key)) ?? '', /e4/);
});

it('SYN-08 does not multiply backups across automatic retries of the same snapshot', async () => {
  const inner = new MemoryCloudRemote();
  let fail = true;
  const remote: CloudRemote = {
    listDocuments: (owner) => inner.listDocuments(owner),
    async upsertDocument(owner, doc) {
      if (fail) throw new Error('network interrupted');
      await inner.upsertDocument(owner, doc);
    },
  };
  await inner.upsertDocument('owner', {
    docKey: StorageKeys.repertoires.key,
    payload: study.replace('e4', 'd4'),
    updatedAt: '2026-01-01',
    deletedAt: null,
    revision: 1,
  });
  const { engine, storage } = await signedEngine(remote);
  await storage.setItem(StorageKeys.repertoires.key, study);
  await engine.sync();
  const afterFirst = (await readBackupIndex(storage)).length;
  assert.ok(afterFirst >= 1);
  await engine.sync();
  await engine.sync();
  assert.equal((await readBackupIndex(storage)).length, afterFirst);
  fail = false;
  await engine.sync();
  const keys = await storage.getAllKeys();
  const backupRoots = keys.filter((key) => /^anychess\.cloud\.backup\..+\.v1$/.test(key) && !key.endsWith('.index.v1'));
  assert.equal(new Set(backupRoots).size, backupRoots.length);
  assert.ok((await readBackupIndex(storage)).length <= afterFirst + 1);
});
