/**
 * Preview vc31/vc32 calls opening-score RPCs after document sync.
 * Production currently lacks those RPCs; document sync must still complete.
 */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, it, type SuiteContext, type TestContext } from 'node:test';
import { CloudSyncEngine } from '../CloudSyncEngine.ts';
import { SupabaseCloudRemote } from '../SupabaseCloud.ts';
import type { SupabaseCloudAuth } from '../SupabaseCloud.ts';
import { MemoryCloudAuth } from '../MemoryCloud.ts';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { setCloudTransferReadersForTests } from '../syncTransport.ts';
import { ExpoOpeningsSqlDatabase } from '../../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import { isSchemaMissingError } from '../diagnostics.ts';
import { CloudOperationError } from '../diagnostics.ts';

const env = { ...process.env };
const oldFetch = globalThis.fetch;
const engines = new Set<CloudSyncEngine>();
const rows = new Map<string, Record<string, unknown>>();

beforeEach((t: SuiteContext | TestContext) => {
  if (!('mock' in t)) throw new Error('expected test mock context');
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () => {
    const db = new DatabaseSync(':memory:');
    return {
      usable: true,
      async exec(sql: string) {
        db.exec(sql);
      },
      async run(sql: string, params: [] = []) {
        db.prepare(sql).run(...params);
      },
      async getAll(sql: string, params: [] = []) {
        return db.prepare(sql).all(...params);
      },
      async getFirst(sql: string, params: [] = []) {
        return db.prepare(sql).get(...params) ?? null;
      },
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
  rows.clear();
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://zqfxnzwtptepulmgpxhb.supabase.co';
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'public-shared-fixture';
  process.env.EXPO_PUBLIC_APP_CLIENT = 'preview';
  setCloudTransferReadersForTests({ transport: async () => 'wifi' });
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.includes('/rpc/')) {
      return Response.json(
        { code: 'PGRST202', message: 'Could not find the function' },
        { status: 404 },
      );
    }
    if ((init?.method ?? 'GET') === 'GET') {
      return Response.json(
        [...rows.values()].filter((row) => url.searchParams.get('user_id') === `eq.${row.user_id}`),
      );
    }
    const data = JSON.parse(String(init?.body)) as Record<string, unknown>;
    rows.set(`${data.user_id}:${data.doc_key}`, data);
    return Response.json([data]);
  };
});

afterEach(() => {
  for (const engine of engines) engine.dispose();
  engines.clear();
  globalThis.fetch = oldFetch;
  setCloudTransferReadersForTests({ transport: null });
  for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
  Object.assign(process.env, env);
});

it('recognizes missing score RPCs as schema_missing', () => {
  assert.equal(
    isSchemaMissingError(new CloudOperationError('schema_missing', 'score.transfer', 'remote', 404)),
    true,
  );
});

it('keeps document sync successful when production score RPCs are absent', async () => {
  const storage = new MemoryKeyValueStorage();
  const auth = new MemoryCloudAuth();
  auth.seed('demo@example.com', 'secret1', 'shared-owner');
  const remoteAuth = {
    token: () => 'preview-fixture-jwt',
    refreshSession: async () => false,
  } as unknown as SupabaseCloudAuth;
  const engine = new CloudSyncEngine(storage, auth, new SupabaseCloudRemote(remoteAuth));
  engines.add(engine);
  await engine.signIn('demo@example.com', 'secret1');
  await storage.setItem(
    StorageKeys.repertoires.key,
    JSON.stringify({
      version: 2,
      folders: [],
      files: [{ id: 'pixel', filename: 'p.pgn', pgnText: '1. e4 *' }],
    }),
  );
  await engine.sync();
  const state = engine.getState();
  assert.equal(state.status, 'synced');
  assert.equal(state.lastError, null);
  assert.ok(state.lastSyncedAt);
  assert.equal(state.scoreSchemaPending, true);
  assert.equal(
    [...rows.values()].some((row) => row.doc_key === StorageKeys.repertoires.key),
    true,
  );
  const local = await storage.getItem(StorageKeys.repertoires.key);
  assert.match(local ?? '', /pixel/);
});
