/**
 * Optional local check: runs the unapplied SQL proposal in an embedded Postgres
 * (PGlite) and compares it with the in-memory server. Never touches Supabase.
 * PGLITE_MODULE=/path/to/@electric-sql/pglite/dist/index.js node ... syncSqlParity.probe.ts
 */
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { Chess } from 'chess.js';
import { importPgnGames } from '../../gameLibrary/importPgnGames.ts';
import { mkdtemp } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { createAccountSpace } from '../accountSpace.ts';
import { ownerIdFromSupabaseUser } from '../remoteOwner.ts';
import { armLocalSyncFoundation, recordSyncMutation, syncPayloadDigest } from '../sync/outbox.ts';
import type { SyncEntityKind } from '../sync/schema.ts';
import { LEGACY_05C_ENTITY_KINDS, SyncTransportError, type RemoteOp, type SyncRequestScope, type SyncTransport } from '../sync/remote/contract.ts';
import { createRpcSyncTransport } from '../sync/remote/rpcTransport.ts';
import { runSyncCycle, type SyncLocalAdapter } from '../sync/remote/session.ts';
import { MemorySyncServer } from './memorySyncServer.ts';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';

type Pg = {
  exec(sql: string): Promise<unknown>;
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  close(): Promise<void>;
};
const { PGlite } = (await import(pathToFileURL(process.env.PGLITE_MODULE!).href)) as { PGlite: new () => Pg };
const dirSql = join(fileURLToPath(import.meta.url), '..', '../../../../../docs/0.1.0/lot05c-supabase/');
const sql = (name: string) => readFileSync(join(dirSql, name), 'utf8');

const A = '01234567-89ab-4def-8123-456789abcdef';
const B = 'fedcba98-7654-4321-8fed-cba987654321';

const pg = new PGlite();
await pg.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth; create table auth.users (id uuid primary key);
  insert into auth.users values ('${A}'), ('${B}');
  grant usage on schema public to anon, authenticated;
`);
await pg.exec(sql('anychess_sync_v1.sql'));
await pg.exec(sql('../lot05d2a-bis-supabase/anychess_sync_protocol_v2.sql'));

async function as<T>(role: string, user: string | null, run: () => Promise<T>): Promise<T> {
  await pg.query(`select set_config('request.jwt.claims', $1, false)`, [user ? JSON.stringify({ sub: user, role }) : '']);
  await pg.exec(`set role ${role}`);
  try {
    return await run();
  } finally {
    await pg.exec('reset role');
  }
}

let chain: Promise<unknown> = Promise.resolve();
function pgTransport(user: string | null): SyncTransport {
  return createRpcSyncTransport((name, args) => {
    const next = chain.then(() =>
      as(user ? 'authenticated' : 'anon', user, async () => {
        try {
          const { rows } = await pg.query<{ r: unknown }>(`select public.${name}($1::jsonb) as r`, [JSON.stringify(args.p_request)]);
          return { data: rows[0].r, error: null };
        } catch (error) {
          const e = error as Error & { code?: string };
          if (!e.message.startsWith('anychess_sync:') && e.code !== '42501') console.error(e);
          return { data: null, error: { message: e.message, code: e.code } };
        }
      }),
    );
    chain = next.catch(() => undefined);
    return next;
  });
}

async function op(opId: string, seq: number, id: string, value: string, baseRevision = 0, kind: RemoteOp['kind'] = 'upsert', entityKind = 'game'): Promise<RemoteOp> {
  const payload = JSON.stringify({ id, value });
  return { opId, seq, entityKind, entityId: id, kind, baseRevision, payloadVersion: 1, payload, digest: await syncPayloadDigest(payload) };
}

async function scenario(make: (user: string) => SyncTransport, quota: (bytes: number) => Promise<void>) {
  const log: unknown[] = [];
  const epochs = new Map<string, string>();
  const anchors = new Map<string, string>();
  const norm = (value: unknown) => {
    let text = JSON.stringify(value, (_k, v: unknown) =>
      v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1))) : v);
    for (const [epoch, name] of epochs) text = text.split(epoch).join(name);
    text = text.replace(/(v1\.E\d+\.\d+\.|"anchor":")([0-9a-f]{16})/g, (_m, prefix: string, anchor: string) => {
      if (!anchors.has(anchor)) anchors.set(anchor, `A${anchors.size}`);
      return prefix + anchors.get(anchor);
    });
    return JSON.parse(text.replace(/\[(\d+), ?(\d+), ?/g, '[$1,$2,'));
  };
  const step = async <T>(p: Promise<T>): Promise<T | null> => {
    try {
      const r = await p;
      log.push(norm(r));
      return r;
    } catch (error) {
      if (!(error instanceof SyncTransportError)) throw error;
      log.push({ error: error.code });
      return null;
    }
  };
  const open = async (user: string, appId: 'preview' | 'dev', installId: string, cursor: string | null = null, restoreEpoch = 0) => {
    const t = make(user);
    const s: SyncRequestScope = { protocol: 2, expectedUserId: user, appId, installId };
    const o = await t.open({ ...s, restoreEpoch, cursor, settledSeq: 0 });
    if (!epochs.has(o.spaceEpoch)) epochs.set(o.spaceEpoch, `E${epochs.size}`);
    log.push(norm(o));
    return { t, s, g: o.generation, o };
  };
  const ready = async (c: Awaited<ReturnType<typeof open>>) => {
    let page: string | null = null;
    let resume = '';
    do {
      const r: Awaited<ReturnType<SyncTransport['snapshot']>> = (await step(c.t.snapshot({ ...c.s, generation: c.g, page, limit: 3 })))!;
      page = r.nextPage;
      resume = r.resumeCursor;
    } while (page);
    await step(c.t.completeReconcile({ ...c.s, generation: c.g, cursor: resume, settledSeq: 0 }));
    return resume;
  };
  const a = await open(A, 'preview', 'i1');
  const push = (ops: RemoteOp[], confirm = false) =>
    step(a.t.push({ ...a.s, generation: a.g, settledSeq: 0, ops, ...(confirm ? { confirmMassDelete: true } : {}) }));
  const first = await op('o1', 1, 'g1', 'é"\\');
  await push([first]);
  await step(a.t.completeReconcile({ ...a.s, generation: a.g, cursor: a.o.head, settledSeq: 0 }));
  const c0 = await ready(a);
  await push([first, first]);
  await push([await op('o1', 1, 'g1', 'other'), { ...first, payload: 'x' }, { ...first, opId: 'o2', entityKind: 'nope' }, { ...first, opId: 'o3', payloadVersion: 9 }, { ...first, opId: '' }]);
  await push([
    await op('o4', 4, 'g1', 'é"\\'),
    await op('o5', 5, 'g1', 'z'),
    await op('o6', 6, 'g1', 'z', 1),
    await op('o7', 7, 'g1', '', 2, 'delete'),
    await op('o8', 8, 'g1', 'z', 3),
    await op('o9', 9, 'g9', 'z', 4),
    await op('o10', 10, 'g9', '', 0, 'delete'),
    await op('o10b', 10, 'host', 'h'),
    await op('o11', 11, 'host:1', 'c', 0, 'upsert', 'annotation'),
    await op('o12', 12, 'host:1', '', 1, 'delete', 'annotation'),
    await op('o13', 13, 'host:1', 'd', 2, 'upsert', 'annotation'),
    await op('o14', 14, 'f1', 'f', 0, 'upsert', 'folder'),
  ]);
  await push([await op('o5', 5, 'g1', 'z')]);
  await step(a.t.lookup({ ...a.s, generation: a.g, ops: [first, await op('o99', 99, 'g1', 'q'), await op('o5', 5, 'g1', 'z')] }));
  const many = await Promise.all(Array.from({ length: 25 }, (_, i) => op(`m${i}`, 20 + i, `G${i}`, 'v')));
  await push(many);
  const p1 = (await step(a.t.pull({ ...a.s, generation: a.g, cursor: c0, limit: 10 })))!;
  await step(a.t.pull({ ...a.s, generation: a.g, cursor: p1.cursor, limit: 200 }));
  await step(a.t.pull({ ...a.s, generation: a.g, cursor: 'bad', limit: 10 }));
  await step(a.t.pull({ ...a.s, generation: a.g + 1, cursor: c0, limit: 10 }));
  const dels = await Promise.all(Array.from({ length: 25 }, (_, i) => op(`d${i}`, 50 + i, `G${i}`, '', 1, 'delete')));
  await push(dels);
  const b = await open(B, 'preview', 'i1');
  await ready(b);
  await step(b.t.pull({ ...b.s, generation: b.g, cursor: c0, limit: 10 }));
  await step(b.t.pull({ ...b.s, expectedUserId: A, generation: b.g, cursor: c0, limit: 10 }));
  const dev = await open(A, 'dev', 'i1');
  await ready(dev);
  const second = await open(A, 'preview', 'i2');
  const c2 = await ready(second);
  await push(dels, true);
  await step(second.t.pull({ ...second.s, generation: second.g, cursor: c2, limit: 200 }));
  const again = await open(A, 'preview', 'i1', c0, 1);
  await ready(again);
  await open(A, 'preview', 'i2', null);
  const dpush = (ops: RemoteOp[]) => step(dev.t.push({ ...dev.s, generation: dev.g, settledSeq: 0, ops }));
  const big = await op('q0', 1, 'q0', 'x'.repeat(100));
  await dpush([big]);
  await quota(big.payload.length + 10);
  await dpush([await op('q1', 2, 'q1', 'y'.repeat(50)), await op('q2', 3, 'q0', 'x', 1), await op('q1', 2, 'q1', 'y'.repeat(50))]);
  await dpush([await op('q3', 4, 'q3', 'z'.repeat(1048576))]);
  await quota(268435456);
  const json = async (opId: string, seq: number, kind: string, id: string, body: object, base = 0, k: RemoteOp['kind'] = 'upsert'): Promise<RemoteOp> => {
    const payload = JSON.stringify(body);
    return { opId, seq, entityKind: kind, entityId: id, kind: k, baseRevision: base, payloadVersion: 1, payload, digest: await syncPayloadDigest(payload) };
  };
  await dpush([
    await json('r1', 10, 'folder', 'fa', { parentId: null }),
    await json('r2', 11, 'folder', 'fb', { parentId: 'fa' }),
    await json('r3', 12, 'folder', 'fa', { parentId: 'fb' }, 1),
    await json('r4', 13, 'folder', 'fc', { parentId: 'fc' }),
    await json('r5', 14, 'game', 'ga', { folderId: 'fb' }),
    await json('r6', 15, 'folder', 'fb', {}, 1, 'delete'),
    await json('r7', 16, 'game', 'gb', { folderId: 'none' }),
    await json('r8', 17, 'annotation', 'ga:3', { comment: 'x' }),
    await json('r9', 18, 'game', 'ga', {}, 1, 'delete'),
    await json('r10', 19, 'annotation', 'ga:3', {}, 1, 'delete'),
    await json('r11', 20, 'game', 'ga', {}, 1, 'delete'),
    await json('r12', 21, 'annotation', 'ga:4', { comment: 'y' }),
  ]);
  const head = (await open(A, 'dev', 'i1', dev.o.head)).o.head;
  const parts = head.split('.');
  await open(A, 'dev', 'i1', [...parts.slice(0, 3), 'f'.repeat(16)].join('.'));
  await open(A, 'dev', 'i9', `v1.${parts[1]}.999.${parts[3]}`);
  await open(A, 'dev', 'i8', c0);
  return log;
}

const memory = new MemorySyncServer(LEGACY_05C_ENTITY_KINDS);
const expected = await scenario((u) => memory.transport(u), async (n) => { memory.quotaBytes = n; });
const actual = await scenario((u) => pgTransport(u), async (n) => { await pg.query('update anychess_sync.spaces set quota_bytes = $1', [n]); });
assert.equal(actual.length, expected.length);
expected.forEach((value, i) => assert.deepEqual(actual[i], value, `step ${i}`));

// Direct table access is closed to clients.
for (const role of ['anon', 'authenticated']) {
  await assert.rejects(as(role, A, () => pg.query('select * from anychess_sync.entities')), /permission denied/);
  await assert.rejects(as(role, A, () => pg.query('select anychess_sync.compact()')), /permission denied/);
}
await assert.rejects(as('anon', null, () => pg.query(`select public.anychess_sync_v1_open('{}'::jsonb)`)), /permission denied/);
// Even the privileged writer role only sees the caller's rows.
const seen = await as('anychess_sync_writer', B, () => pg.query<{ n: number }>('select count(*)::int as n from anychess_sync.entities'));
assert.equal(seen.rows[0].n, 0);
await assert.rejects(
  as('anychess_sync_writer', B, () => pg.query(`insert into anychess_sync.spaces (user_id, app_id) values ('${A}', 'dev') on conflict do nothing`)),
  /row-level security/,
);

// Compaction.
await pg.exec(`update anychess_sync.entities set updated_at = now() - interval '200 days';
  update anychess_sync.receipts set created_at = now() - interval '200 days';
  update anychess_sync.installations set cursor_seq = (select head from anychess_sync.spaces s where s.user_id = installations.user_id and s.app_id = installations.app_id), settled_seq = 1000;`);
const compacted = (await pg.query<{ r: { tombstones: number; receipts: number } }>('select anychess_sync.compact() as r')).rows[0].r;
assert.equal(compacted.tombstones, 28);
assert.ok(compacted.receipts > 50);
const floor = (await pg.query<{ receipt_floor: number }>(`select receipt_floor::int from anychess_sync.installations where install_id = 'i1' and user_id = '${A}' and app_id = 'preview'`)).rows[0];
assert.equal(floor.receipt_floor, 74);

// The protocol session drives the SQL functions end to end.
const adapter: SyncLocalAdapter = {
  kinds: LEGACY_05C_ENTITY_KINDS,
  async list(db) {
    const rows = await db.getAll<{ kind: string; id: string; payload: string }>('select kind, id, payload from h');
    return rows.map((r) => ({ entityKind: r.kind as SyncEntityKind, entityId: r.id, payload: r.payload }));
  },
  async read(db, entityKind, entityId) {
    const row = await db.getFirst<{ payload: string }>('select payload from h where kind = ? and id = ?', [entityKind, entityId]);
    return row ? { entityKind, entityId, payload: row.payload } : null;
  },
  async apply(db, e) {
    if (e.deleted) await db.run('delete from h where kind = ? and id = ?', [e.entityKind, e.entityId]);
    else await db.run('insert or replace into h values (?, ?, ?)', [e.entityKind, e.entityId, e.payload]);
  },
};
const tmp = await mkdtemp(join(tmpdir(), 'lot05c-sql-'));
const owner = ownerIdFromSupabaseUser(B);
const devices = [0, 1].map((n) => NodeOpeningsSqlDatabase.open(join(tmp, `${n}.db`)));
for (const db of devices) {
  await createAccountSpace(db, owner, 's');
  await db.exec('create table h (kind text, id text, payload text, primary key (kind, id))');
  await armLocalSyncFoundation(db);
  for (let n = 0; n < 5; n++) await db.run('insert into h values (?, ?, ?)', ['game', `legacy${devices.indexOf(db)}-${n}`, `{"n":${n}}`]);
}
const cycle = (db: NodeOpeningsSqlDatabase) => runSyncCycle({ db, ownerId: owner, transport: pgTransport(B), adapter, harness: true, pageSize: 3, initialPublication: 'grant' });
assert.equal((await cycle(devices[0])).pushed, 5);
assert.equal((await cycle(devices[1])).pushed, 5);
await devices[0].withTransaction(async (tx) => {
  await tx.run(`update h set payload = '{"n":42}' where id = 'legacy0-0'`);
  await recordSyncMutation(tx, { ownerId: owner, entityKind: 'game', entityId: 'legacy0-0', opKind: 'update', localRevision: 2, payload: '{"n":42}' });
});
await cycle(devices[0]);
await cycle(devices[1]);
const dump = async (db: NodeOpeningsSqlDatabase) => JSON.stringify(await db.getAll('select * from h order by id'));
assert.equal(await dump(devices[0]), await dump(devices[1]));
for (const db of devices) await db.close();
await removeSqlitePreviewTempRoot(tmp);

// Storage measurement on generated legal games imported by the app's PGN importer.
const sample = Number(process.env.SYNC_SAMPLE ?? 300);
let seed = 42;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const full: string[] = [];
const compact: string[] = [];
while (full.length < sample) {
  const chess = new Chess();
  const plies = 50 + Math.floor(rand() * 70);
  for (let i = 0; i < plies && !chess.isGameOver(); i++) {
    const moves = chess.moves();
    chess.move(moves[Math.floor(rand() * moves.length)]);
  }
  chess.setHeader('Event', `Tournoi ${full.length % 40}`);
  chess.setHeader('White', `Joueur ${full.length}`);
  chess.setHeader('Black', `Adversaire ${full.length % 300}`);
  chess.setHeader('Date', '2026.12.01');
  const game = importPgnGames(chess.pgn(), { fileName: 'mesure.pgn' }).imported[0];
  if (!game) continue;
  const meta = { id: game.id, folderId: 'folder_m1', displayName: game.displayName ?? '', fingerprint: game.fingerprint, headers: game.headers, initialFen: game.initialFen };
  full.push(JSON.stringify({ ...meta, moves: game.moves, rawPgn: game.source.rawPgn }));
  compact.push(JSON.stringify({ ...meta, pgn: game.source.rawPgn }));
}
const size = async () => Number((await pg.query<{ b: number }>(`select pg_total_relation_size('anychess_sync.entities')::bigint as b`)).rows[0].b);
const measure = async (rows: string[], prefix: string, offset: number) => {
  const before = await size();
  await pg.query(
    `insert into anychess_sync.entities (user_id, app_id, entity_kind, entity_id, rank, revision, change_seq, payload_version, payload, digest, origin_install_id, anchor)
     select $1, 'dev', 'game', $3 || g, 2, 1, $4::bigint + g, 1, p, sha256(convert_to(p, 'UTF8')), 'install-' || repeat('a', 32), repeat('0', 16)
     from jsonb_array_elements_text($2::jsonb) with ordinality as t(p, g)`,
    [A, JSON.stringify(rows), prefix, offset],
  );
  const after = await size();
  const avg = Math.round(rows.reduce((n, r) => n + Buffer.byteLength(r), 0) / rows.length);
  const wire = JSON.stringify(rows.map((payload) => ({ entityKind: 'game', entityId: 'game_mabcdefgh_12345678', revision: 1, changeSeq: 1000, deleted: false, payloadVersion: 1, payload, digest: 'f'.repeat(64), originInstallId: 'install-' + 'a'.repeat(32), anchor: 'a'.repeat(16) })));
  return { payloadBytes: avg, storedBytes: Math.round((after - before) / rows.length), wireBytes: Math.round(Buffer.byteLength(wire) / rows.length), gzipBytes: Math.round(gzipSync(wire).length / rows.length) };
};
const compactSize = await measure(compact, 'game_c', 1000);
const fullSize = await measure(full, 'game_f', 1000 + sample);
const rb = (await pg.query<{ b: number }>(`select pg_total_relation_size('anychess_sync.receipts')::bigint as b`)).rows[0].b;
await pg.query(
  `insert into anychess_sync.receipts (user_id, app_id, op_id, fingerprint, outcome, revision, change_seq, install_id, seq)
   select $1, 'dev', 'op-' || md5(g::text), sha256(convert_to(g::text, 'UTF8')), 'applied', 1, g, 'install-' || repeat('a', 32), g from generate_series(1, 10000) g`,
  [A],
);
const ra = (await pg.query<{ b: number }>(`select pg_total_relation_size('anychess_sync.receipts')::bigint as b`)).rows[0].b;

const ab = (await pg.query<{ b: number }>(`select pg_total_relation_size('anychess_sync.anchors')::bigint as b`)).rows[0].b;
await pg.query(`insert into anychess_sync.anchors (user_id, app_id, seq, anchor) select $1, 'dev', 1000 + g, left(md5(g::text), 16) from generate_series(1, 10000) g`, [A]);
const aa = (await pg.query<{ b: number }>(`select pg_total_relation_size('anychess_sync.anchors')::bigint as b`)).rows[0].b;

// Rollback refuses to drop data, account deletion cascades, empty rollback succeeds.
await assert.rejects(pg.exec(sql('anychess_sync_v1_rollback.sql')), /rollback_refused/);
await pg.exec('rollback');
await pg.exec(sql('anychess_sync_v1_disable.sql'));
await assert.rejects(as('authenticated', A, () => pg.query(`select public.anychess_sync_v1_open('{}'::jsonb)`)), /permission denied/);
await pg.exec('delete from auth.users');
assert.equal((await pg.query<{ n: number }>('select count(*)::int as n from anychess_sync.entities')).rows[0].n, 0);
await pg.exec(sql('../lot05d2a-bis-supabase/anychess_sync_protocol_v2_rollback.sql'));
await pg.exec(sql('anychess_sync_v1_rollback.sql'));
assert.equal((await pg.query<{ n: number }>(`select count(*)::int as n from pg_namespace where nspname = 'anychess_sync'`)).rows[0].n, 0);
await pg.close();

console.log(JSON.stringify({
  paritySteps: expected.length,
  compacted,
  compactSize,
  fullSize,
  storedBytesPerAnchor: Math.round((Number(aa) - Number(ab)) / 10000),
  storedBytesPerReceipt: Math.round((Number(ra) - Number(rb)) / 10000),
}, null, 2));
