/**
 * Optional local check of the unapplied version 2 payload validation in PGlite.
 * Never touches Supabase.
 * PGLITE_MODULE=/path/to/@electric-sql/pglite/dist/index.js node ... syncPayloadV2Sql.probe.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { syncPayloadDigest } from '../sync/outbox.ts';
import { canonicalJson, isValidLibraryPayload } from '../sync/payload.ts';
import type { RemoteOp, SyncRequestScope, SyncTransport } from '../sync/remote/contract.ts';
import { createRpcSyncTransport } from '../sync/remote/rpcTransport.ts';
import { Device, replaceLine, FEN_PGN, PLAIN_PGN, RICH_PGN, USER_A, USER_B } from './lot05d1Fixture.ts';
import { MemorySyncServer } from './memorySyncServer.ts';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';

type Pg = { exec(sql: string): Promise<unknown>; query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>; close(): Promise<void> };
const { PGlite } = (await import(pathToFileURL(process.env.PGLITE_MODULE!).href)) as { PGlite: new () => Pg };
const docs = join(fileURLToPath(import.meta.url), '..', '../../../../../docs/0.1.0/');
const pg = new PGlite();
await pg.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth; create table auth.users (id uuid primary key);
  insert into auth.users values ('${USER_A}'), ('${USER_B}');
  grant usage on schema public to anon, authenticated;
`);
await pg.exec(readFileSync(join(docs, 'lot05c-supabase/anychess_sync_v1.sql'), 'utf8'));
await pg.exec(readFileSync(join(docs, 'lot05d1-supabase/anychess_sync_payload_v2.sql'), 'utf8'));

let chain: Promise<unknown> = Promise.resolve();
const pgTransport = (user: string): SyncTransport =>
  createRpcSyncTransport((name, args) => {
    const next = chain.then(async () => {
      await pg.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: user, role: 'authenticated' })]);
      await pg.exec('set role authenticated');
      try {
        const { rows } = await pg.query<{ r: unknown }>(`select public.${name}($1::jsonb) as r`, [JSON.stringify(args.p_request)]);
        return { data: rows[0].r, error: null };
      } catch (error) {
        const e = error as Error & { code?: string };
        if (!e.message.startsWith('anychess_sync:')) console.error(e);
        return { data: null, error: { message: e.message, code: e.code } };
      } finally {
        await pg.exec('reset role');
      }
    });
    chain = next.catch(() => undefined);
    return next;
  });

const dir = await mkdtemp(join(tmpdir(), 'lot05d1-sql-'));
const a = await new Device(join(dir, 'a.db'), USER_A, 'sa', pgTransport(USER_A)).open();
const b = await new Device(join(dir, 'b.db'), USER_A, 'sb', pgTransport(USER_A)).open();
const folder = await a.store.createFolder('Dossier « é »');
const sub = await a.store.createFolder('Sous', folder.id);
const rich = await a.import(RICH_PGN, sub.id);
await a.import(FEN_PGN);
await a.import(PLAIN_PGN, folder.id);
await a.store.updateGameMoveComment(rich.id, 2, 'Tab\tquote " \\ \u0001 😀');
const entities = await a.client.adapter.list(a.db);

const cases: Array<[string, string, string, boolean]> = entities.map((e) => [e.entityKind, e.entityId, e.payload, false]);
const game = entities.find((e) => e.entityId === rich.id)!;
const mutate = (f: (p: any) => void) => {
  const p = JSON.parse(game.payload);
  f(p);
  cases.push(['game', game.entityId, canonicalJson(p), false]);
};
mutate((p) => (p.headers['\u0001k'] = 'x\u001f\u2028'));
mutate((p) => (p.headers['😀'] = 1));
mutate((p) => (p.headers['\uffff'] = -5));
mutate((p) => delete p.moves);
mutate((p) => (p.extra = 1));
mutate((p) => (p.folderId = ''));
mutate((p) => (p.moves = [['e4']]));
mutate((p) => (p.moves = [['e4', 'f', {}]]));
mutate((p) => (p.moves = [['e4', 'f', { comment: 'c' }]]));
mutate((p) => (p.moves = [['e4', 'f', { comment: ' ' }]]));
mutate((p) => (p.moves = [{ san: 'e4', ply: 3, comment: 'c' }]));
mutate((p) => (p.moves = ['e4', { san: 'e5' }]));
mutate((p) => (p.source = null));
mutate((p) => (p.source = { pgn: 1, provenance: null }));
mutate((p) => (p.extraAnnotations = [{ kind: 'b', payload: '{}', updatedAt: 1 }, { kind: 'a', payload: '{}', updatedAt: 1 }]));
mutate((p) => (p.extraAnnotations = [{ kind: 'a', payload: '{}', updatedAt: 1 }]));
mutate((p) => (p.importedAt = '1'));
cases.push(['game', game.entityId, JSON.stringify(JSON.parse(game.payload), null, 2), false]);
cases.push(['game', game.entityId, game.payload.replace(/"importedAt":\d+/, '"importedAt":1.0'), false]);
cases.push(['game', game.entityId, 'nope', false]);
cases.push(['game', 'x', canonicalJson({ v: 2, id: 'x', deleted: true }), true]);
cases.push(['game', 'x', canonicalJson({ v: 2, id: 'y', deleted: true }), true]);
cases.push(['annotation', 'x:0', canonicalJson({ v: 2, id: 'x:0', deleted: true }), true]);
cases.push(['annotation', 'x:1', canonicalJson({ v: 2, gameId: 'x', ply: 1, target: 'a'.repeat(64), comment: '  ', clock: null }), false]);
cases.push(['annotation', 'x:1', canonicalJson({ v: 2, gameId: 'x', ply: 1, comment: 'c' }), false]);
cases.push(['annotation', `${game.entityId}:3`, canonicalJson({ v: 2, gameId: game.entityId, ply: 3, target: 'a'.repeat(64), comment: 'c', clock: null }), false]);
cases.push(['annotation', `${game.entityId}:3`, canonicalJson({ v: 2, gameId: game.entityId, ply: 3, target: 'zz', comment: 'c', clock: null }), false]);
cases.push(['folder', 'folder_system_unfiled', canonicalJson({ v: 2, id: 'folder_system_unfiled', deleted: true }), true]);
let deep: unknown = 1;
for (let i = 0; i < 31; i++) deep = [deep];
cases.push(['game', game.entityId, game.payload.replace('"headers":{', `"headers":{"deep":${JSON.stringify(deep)},`), false]);

let accepted = 0;
for (const [kind, id, text, deleted] of cases) {
  const { rows } = await pg.query<{ ok: boolean }>('select coalesce(anychess_sync.valid_payload_v2($1, $2, $3, $4), false) as ok', [kind, id, text, deleted]);
  const expected = isValidLibraryPayload(kind, id, text, deleted);
  assert.equal(rows[0].ok, expected, `${kind} ${id} ${text.slice(0, 120)}`);
  if (expected) accepted++;
}

// Same outcomes from the simulator and SQL for a mixed batch.
async function outcomes(t: SyncTransport) {
  const s: SyncRequestScope = { protocol: 1, expectedUserId: USER_B, appId: 'preview', installId: 'p' };
  const { generation } = await t.open({ ...s, restoreEpoch: 0, cursor: null, settledSeq: 0 });
  const snap = await t.snapshot({ ...s, generation, page: null, limit: 10 });
  await t.completeReconcile({ ...s, generation, cursor: snap.resumeCursor, settledSeq: 0 });
  const ops: RemoteOp[] = [];
  for (const [i, [kind, id, payload, deleted]] of cases.entries()) {
    ops.push({ opId: `o${i}`, seq: i + 1, entityKind: kind, entityId: id, kind: deleted ? 'delete' : 'upsert', baseRevision: 0, payloadVersion: 2, payload, digest: await syncPayloadDigest(payload) });
  }
  const res = await t.push({ ...s, generation, settledSeq: 0, ops });
  return res.results.map((r) => [r.outcome, 'code' in r ? r.code : 'reason' in r ? r.reason : '']);
}
const sqlOutcomes = await outcomes(pgTransport(USER_B));
assert.deepEqual(sqlOutcomes, await outcomes(new MemorySyncServer().transport(USER_B)));
assert.ok(sqlOutcomes.some(([, code]) => code === 'target_mismatch'));

// Two real libraries through the SQL functions.
await a.sync({ initialPublication: 'grant' });
await b.sync({ initialPublication: 'grant' });
assert.deepEqual(await b.entities(), await a.entities());
await b.store.renameGame(rich.id, 'Retour');
await b.store.updateGameMoveComment(rich.id, 1, 'Depuis B');
await b.sync();
await a.sync();
assert.deepEqual(await a.entities(), await b.entities());
assert.equal((await a.store.getGame(rich.id))!.displayName, 'Retour');

// A reader and a fresh installation observe a committed game before its annotation.
const split = await a.import('1. d4 d5 2. c4 {old} *');
await a.sync();
await b.sync();
await replaceLine(a, split.id, '1. d4 Nf6 2. Nc3 {new} *');
const c = await new Device(join(dir, 'c.db'), USER_A, 'sc', pgTransport(USER_A)).open();
const transport = a.transport;
let pushes = 0;
a.use({
  ...transport,
  push: async (request) => {
    const response = await transport.push(request);
    if (++pushes === 1) {
      assert.deepEqual(request.ops.map(op => op.entityKind), ['game']);
      for (const device of [b, c]) {
        assert.equal((await device.sync({ pageSize: 1 })).dependencies, 1);
        await device.restart();
      }
    }
    return response;
  },
});
await a.sync();
assert.equal(pushes, 2);
for (const device of [a, b, c]) {
  assert.equal((await device.sync({ pageSize: 1 })).dependencies, 0);
  assert.deepEqual(await device.entities(), await a.entities());
  assert.deepEqual(await device.conflicts(), []);
  assert.deepEqual(await device.pending(), []);
}
await c.db.close();

const t0 = performance.now();
for (let i = 0; i < 50; i++) await pg.query('select anychess_sync.valid_payload_v2($1, $2, $3, false)', ['game', game.entityId, game.payload]);
const validationMs = Number(((performance.now() - t0) / 50).toFixed(2));

// Storage of real version 2 payloads for generated legal games.
const { Chess } = await import('chess.js');
const { importPgnGames } = await import('../../gameLibrary/importPgnGames.ts');
const sample = await new Device(join(dir, 's.db'), USER_A, 'ss', pgTransport(USER_A)).open(false);
let seed = 42;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const games: import("../../gameLibrary/types.ts").ImportedChessGame[] = [];
while (games.length < 200) {
  const chess = new Chess();
  const plies = 50 + Math.floor(rand() * 70);
  for (let i = 0; i < plies && !chess.isGameOver(); i++) {
    const moves = chess.moves();
    chess.move(moves[Math.floor(rand() * moves.length)]);
  }
  chess.setHeader('Event', `Tournoi ${games.length % 40}`);
  chess.setHeader('White', `Joueur ${games.length}`);
  chess.setHeader('Black', `Adversaire ${games.length % 300}`);
  chess.setHeader('Date', '2026.12.01');
  const g = importPgnGames(chess.pgn(), { fileName: 'mesure.pgn' }).imported[0];
  if (g) games.push(g);
}
await sample.store.addGames(games);
const rows = (await sample.client.adapter.list(sample.db)).filter((e) => e.entityKind === 'game').map((e) => e.payload);
await sample.db.close();
const size = async () => Number((await pg.query<{ b: number }>(`select pg_total_relation_size('anychess_sync.entities')::bigint as b`)).rows[0].b);
const before = await size();
await pg.query(
  `insert into anychess_sync.entities (user_id, app_id, entity_kind, entity_id, rank, revision, change_seq, payload_version, payload, digest, origin_install_id, anchor)
   select $1, 'preview', 'game', 'game_m' || g, 2, 1, 100000 + g, 2, p, sha256(convert_to(p, 'UTF8')), 'install-' || repeat('a', 32), repeat('0', 16)
   from jsonb_array_elements_text($2::jsonb) with ordinality as t(p, g)`,
  [USER_A, JSON.stringify(rows)],
);
const storedBytes = Math.round(((await size()) - before) / rows.length);
const payloadBytes = Math.round(rows.reduce((n, r) => n + Buffer.byteLength(r), 0) / rows.length);
const wire = JSON.stringify(rows.map((payload) => ({ entityKind: 'game', entityId: 'game_mabcdefgh_12345678', revision: 1, changeSeq: 1000, deleted: false, payloadVersion: 2, payload, digest: 'f'.repeat(64), originInstallId: 'install-' + 'a'.repeat(32), anchor: 'a'.repeat(16) })));
const { gzipSync } = await import('node:zlib');
console.log(JSON.stringify({
  cases: cases.length, accepted, validationMs, payloadBytes, storedBytes,
  wireBytes: Math.round(Buffer.byteLength(wire) / rows.length), gzipBytes: Math.round(gzipSync(wire).length / rows.length),
}));
await a.db.close();
await b.db.close();
await pg.close();
await removeSqlitePreviewTempRoot(dir);
