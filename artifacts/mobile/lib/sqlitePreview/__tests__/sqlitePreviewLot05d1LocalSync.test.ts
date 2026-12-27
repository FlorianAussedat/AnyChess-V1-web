import assert from 'node:assert/strict';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { serializeReaderGamePgn } from '../../analysis/exportEnrichedPgn.ts';
import { readMainLineComments, stripMainLineComments, writeMainLineComments } from '../../gameLibrary/mainLineComments.ts';
import {
  bindSavedReaderGame,
  libraryReaderGame,
  resumeLibraryReaderGame,
  saveReaderComment,
  saveReaderGameToLibrary,
  updateReaderGameInLibrary,
} from '../../gameLibrary/saveReaderGameToLibrary.ts';
import { UNFILED_GAME_FOLDER_ID } from '../../gameLibrary/unfiledFolder.ts';
import { createGameReaderState, goToNode } from '../../gameReader/gameReaderState.ts';
import { playMoveOnReader } from '../../gameReader/explorationMoves.ts';
import { parseReaderPgn } from '../../gameReader/parseReaderPgn.ts';
import { mainLineNodeIds, readerTreeSignature, removeReaderVariation, setReaderNodeComment } from '../../gameReader/readerEdits.ts';
import type { ReaderGame } from '../../gameReader/types.ts';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { parsePgn } from '../../repertoire/pgnParser.ts';
import { createAccountSpace } from '../accountSpace.ts';
import { acquireGuestDatabase, admitGuestAccessForTests, closeGuestDatabaseForTests, setGuestDatabaseOpenerForTests } from '../guestAccess.ts';
import { createGuestGameLibraryStore, type GuestLibraryStore } from '../guestLibraryStore.ts';
import { validateGuestSnapshot } from '../guestSnapshotValidate.ts';
import { requireActiveOwnerSession } from '../ownerSessionContext.ts';
import { ownerIdFromSupabaseUser } from '../remoteOwner.ts';
import { armLocalSyncFoundation, listSyncConflictVersions, syncPayloadDigest } from '../sync/outbox.ts';
import { canonicalJson, decodeLibraryPayload, encodeLibraryPayload, GAME_FIELDS, isValidLibraryPayload, type GamePayload } from '../sync/payload.ts';
import { entityParent, SyncTransportError, validatePayload, type RemoteOp, type SyncRequestScope, type SyncTransport } from '../sync/remote/contract.ts';
import { LibrarySyncAdapter } from '../sync/remote/libraryAdapter.ts';
import { LibrarySyncClient } from '../sync/remote/libraryClient.ts';
import { captureSyncStateBeforeRestore, reconcileSyncStateAfterRestore } from '../sync/restore.ts';
import { Device, FEN_PGN, PLAIN_PGN, RICH_PGN, USER_A, USER_B, world } from './lot05d1Fixture.ts';
import { MemorySyncServer } from './memorySyncServer.ts';

async function same(a: Device, b: Device) {
  assert.deepEqual(await a.entities(), await b.entities());
  const ca = await a.content();
  const cb = await b.content();
  assert.deepEqual(ca.folders, cb.folders);
  assert.equal(ca.games.length, cb.games.length);
  for (let i = 0; i < ca.games.length; i++) {
    const x = ca.games[i]!;
    const y = cb.games[i]!;
    const strip = (g: typeof x) => ({ ...g, source: { ...g.source, rawPgn: stripMainLineComments(g.source.rawPgn ?? '') } });
    assert.deepEqual(strip(x), strip(y));
    const rx = libraryReaderGame((await a.store.getGame(x.id))!);
    const ry = libraryReaderGame((await b.store.getGame(y.id))!);
    assert.equal(readerTreeSignature(rx, { mainComments: true }), readerTreeSignature(ry, { mainComments: true }));
    assert.equal(serializeReaderGamePgn(rx), serializeReaderGamePgn(ry));
  }
}

async function coherent(d: Device, gameId: string) {
  const game = (await d.store.getGame(gameId))!;
  const comments = game.moves.map((m) => (m.comment ?? '').trim());
  assert.deepEqual(readMainLineComments(game.source.rawPgn!), comments);
  const rows = await d.db.getAll<{ kind: string; payload_json: string }>(
    "SELECT kind, payload_json FROM game_annotations WHERE game_id = ? AND kind LIKE 'move-comment:%'", [gameId],
  );
  const projected = new Map(rows.map((r) => [Number(r.kind.split(':')[1]), JSON.parse(r.payload_json).comment as string]));
  assert.deepEqual(comments.map((_, i) => projected.get(i + 1) ?? ''), comments);
  await validateGuestSnapshot(d.db, d.space, '1', d.owner);
}

async function pair(w: Parameters<Parameters<typeof world>[0]>[0]) {
  const a = await w.device();
  const b = await w.device();
  await a.sync();
  await b.sync();
  return { a, b };
}

async function exchange(a: Device, b: Device) {
  await a.sync();
  await b.sync();
  await a.sync();
}

function findNode(game: ReaderGame, san: string, depth?: number) {
  const node = Object.values(game.nodesById).find((n) => n.san === san && (depth === undefined || n.depth === depth));
  assert.ok(node, san);
  return node;
}

describe('Lot 05D.1 canonical payloads', () => {
  it('serialises independently of key order', () => {
    assert.equal(canonicalJson({ b: 1, a: [true, null, { d: 'x', c: 'é' }] }), canonicalJson({ a: [true, null, { c: 'é', d: 'x' }], b: 1 }));
    assert.equal(canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
    assert.throws(() => canonicalJson({ a: 1.5 }), /number/);
    assert.throws(() => canonicalJson({ a: '\ud800' }), /surrogate/);
  });

  it('carries every business field of a game and refuses malformed payloads', async () => {
    await world(async (w) => {
      const a = await w.device();
      const folder = await a.store.createFolder('Classiques');
      const game = await a.import(RICH_PGN, folder.id, 'lyon.pgn');
      const op = (await a.ops()).find((o) => o.entity_kind === 'game')!;
      const payload = decodeLibraryPayload('game', game.id, op.payload) as GamePayload;
      assert.deepEqual(Object.keys(payload).sort(), [...GAME_FIELDS].sort());
      assert.equal(payload.folderId, folder.id);
      assert.equal(payload.headers.whiteElo, '2140');
      assert.equal(payload.headers.timeControl, '5400+30');
      assert.equal(payload.result, '1-0');
      assert.equal(payload.hasVariations, true);
      assert.match(payload.source!.pgn, /Steinitz/);
      assert.match(payload.source!.pgn, /\[Annotator "Club"\]/);
      assert.match(payload.source!.pgn, /Partie commentée/);
      assert.doesNotMatch(payload.source!.pgn, /Finale berlinoise/);
      assert.deepEqual(payload.moves[0], ['e4', game.moves[0]!.fenAfter]);
      const note = JSON.parse((await a.ops()).find((o) => o.entity_id === `${game.id}:1`)!.payload);
      assert.equal(note.clock, '1:29:50');
      assert.match(note.target, /^[0-9a-f]{64}$/);
      assert.deepEqual(payload.moves[1], ['e5', game.moves[1]!.fenAfter, { nags: ['$1'] }]);

      const bad = (change: (p: Record<string, unknown>) => void) => {
        const copy = JSON.parse(op.payload) as Record<string, unknown>;
        change(copy);
        return canonicalJson(copy);
      };
      for (const text of [
        JSON.stringify(payload, null, 1),
        bad((p) => delete p.moves),
        bad((p) => (p.future = 1)),
        bad((p) => (p.id = 'other')),
        bad((p) => (p.folderId = 3)),
        bad((p) => (p.v = 3)),
        bad((p) => (p.moves = [['e4', 'fen', { comment: 'x' }]])),
        'not json',
      ]) {
        assert.equal(validatePayload('game', game.id, 2, text, false), 'invalid_payload');
        assert.throws(() => entityParent('game', game.id, text, 2), /invalid_payload/);
      }
      assert.equal(isValidLibraryPayload('annotation', `${game.id}:2`, canonicalJson({ v: 2, gameId: game.id, ply: 1, target: 'a'.repeat(64), comment: 'x', clock: null })), false);
      assert.equal(isValidLibraryPayload('folder', UNFILED_GAME_FOLDER_ID, canonicalJson({ v: 2, id: UNFILED_GAME_FOLDER_ID, deleted: true }), true), false);
    });
  });

  it('rejects invalid payloads on the server before reading references', async () => {
    const server = new MemorySyncServer();
    const t = server.transport(USER_A);
    const scope: SyncRequestScope = { protocol: 2, expectedUserId: USER_A, appId: 'preview', installId: 'i' };
    const { generation } = await t.open({ ...scope, restoreEpoch: 0, cursor: null, settledSeq: 0 });
    const snap = await t.snapshot({ ...scope, generation, page: null, limit: 10 });
    await t.completeReconcile({ ...scope, generation, cursor: snap.resumeCursor, settledSeq: 0 });
    const payload = canonicalJson({ v: 2, id: 'g', folderId: 'missing' });
    const op: RemoteOp = { opId: 'o1', seq: 1, entityKind: 'game', entityId: 'g', kind: 'upsert', baseRevision: 0, payloadVersion: 2, payload, digest: await syncPayloadDigest(payload) };
    const [res] = (await t.push({ ...scope, generation, settledSeq: 0, ops: [op] })).results;
    assert.deepEqual(res, { opId: 'o1', outcome: 'rejected', code: 'invalid_payload' });
    const [look] = (await t.lookup({ ...scope, generation, ops: [op] })).results;
    assert.deepEqual(look, res);
    assert.equal(server.entities(USER_A, 'preview').length, 0);
  });

  it('refuses an invalid remote payload on the client without moving the cursor', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      await a.import(PLAIN_PGN);
      await a.sync();
      const base = b.transport;
      b.use({
        ...base,
        pull: async (r) => {
          const page = await base.pull(r);
          return { ...page, entities: page.entities.map((e) => ({ ...e, payloadVersion: 1 })) };
        },
      });
      await assert.rejects(b.sync(), /remote_sync_unsupported/);
      assert.equal((await b.store.listGames()).length, 0);
      const { pageHash } = await import('../sync/remote/contract.ts');
      b.use({
        ...base,
        pull: async (r) => {
          const page = await base.pull(r);
          const entities = await Promise.all(page.entities.map(async (e) => {
            const payload = canonicalJson({ v: 2, id: e.entityId });
            return { ...e, payload, digest: await syncPayloadDigest(payload) };
          }));
          return { ...page, entities, pageHash: pageHash(entities) };
        },
      });
      await assert.rejects(b.sync(), (e: { detail?: string }) => e.detail === 'entity_schema');
      assert.equal((await b.store.listGames()).length, 0);
      b.use(base);
      await b.sync();
      await same(a, b);
    });
  });

  it('patches main-line comments without touching the rest of the PGN', () => {
    const base = stripMainLineComments(RICH_PGN)!;
    const comments = readMainLineComments(RICH_PGN)!;
    assert.equal(comments.length, 16);
    const written = writeMainLineComments(base, comments)!;
    assert.equal(stripMainLineComments(written), base);
    assert.deepEqual(readMainLineComments(written), comments);
    assert.equal(writeMainLineComments(RICH_PGN, comments), RICH_PGN);
    const odd = '1.e4{a}e5 {b}(1...c5 {c}) 2.Nf3';
    const oddBase = stripMainLineComments(odd)!;
    assert.equal(stripMainLineComments(writeMainLineComments(oddBase, ['x', 'y', 'z'])!), oddBase);
    assert.deepEqual(readMainLineComments(writeMainLineComments(oddBase, ['x', 'y', 'z'])!), ['x', 'y', 'z']);
  });
});

describe('Lot 05D.1 annotation persistence', () => {
  it('persists a comment edited in the reader after a first save', async () => {
    await world(async (w) => {
      const a = await w.device();
      const parsed = parseReaderPgn(PLAIN_PGN);
      assert.ok(parsed.ok);
      const saved = (await saveReaderGameToLibrary({ game: parsed.game, store: a.store }))!;
      const bound = bindSavedReaderGame(parsed.game, saved)!;
      assert.ok(bound);
      const node = mainLineNodeIds(bound)[1]!;
      const first = await saveReaderComment({ gameId: saved.id, game: bound, nodeId: node, comment: 'Réponse symétrique', store: a.store });
      assert.equal(first?.changed, true);
      await a.restart();
      const reopened = libraryReaderGame((await a.store.getGame(saved.id))!);
      assert.equal(reopened.nodesById[mainLineNodeIds(reopened)[1]!]!.comment, 'Réponse symétrique');
      await coherent(a, saved.id);

      const edited = setReaderNodeComment(reopened, mainLineNodeIds(reopened)[1]!, 'Autre idée');
      await saveReaderGameToLibrary({ game: edited, store: a.store, libraryId: saved.id });
      assert.equal((await a.store.getGame(saved.id))!.moves[1]!.comment, 'Autre idée');
      await coherent(a, saved.id);

      const again = libraryReaderGame((await a.store.getGame(saved.id))!);
      await saveReaderComment({ gameId: saved.id, game: again, nodeId: mainLineNodeIds(again)[1]!, comment: '', store: a.store });
      await a.restart();
      const cleared = (await a.store.getGame(saved.id))!;
      assert.equal(cleared.moves[1]!.comment, undefined);
      assert.doesNotMatch(serializeReaderGamePgn(libraryReaderGame(cleared)), /Autre idée/);
      await coherent(a, saved.id);
    });
  });

  it('keeps exploration out of a comment save and stores variation comments', async () => {
    await world(async (w) => {
      const a = await w.device();
      const game = await a.import(RICH_PGN);
      const reader = libraryReaderGame(game);
      const state = playMoveOnReader(goToNode(createGameReaderState(reader), mainLineNodeIds(reader)[0]!), 'c7', 'c5');
      const explored = state.game;
      const variation = findNode(explored, 'd6', 2);
      await saveReaderComment({ gameId: game.id, game: explored, nodeId: variation.id, comment: 'Défense solide', store: a.store });
      const stored = (await a.store.getGame(game.id))!;
      assert.match(stored.source.rawPgn!, /Défense solide/);
      assert.doesNotMatch(stored.source.rawPgn!, /c5/);
      assert.equal(stored.headers.round, '3');
      assert.equal(stored.headers.variation, 'Berlin Defense');
      assert.equal(stored.moves[0]!.clock, '1:29:50');
      assert.match(stored.source.rawPgn!, /\[Annotator "Club"\]/);
      await coherent(a, game.id);
    });
  });

  it('refuses to overwrite a game changed since the reader opened it', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const game = await a.import(PLAIN_PGN);
      await exchange(a, b);
      const opened = libraryReaderGame((await b.store.getGame(game.id))!);
      const draft = setReaderNodeComment(opened, mainLineNodeIds(opened)[0]!, 'local');
      await a.store.updateGameMoveComment(game.id, 2, 'distant');
      await exchange(a, b);
      const stored = (await b.store.getGame(game.id))!;
      assert.equal(libraryReaderGame(stored).moves[1]!.comment, 'distant');
      assert.equal(resumeLibraryReaderGame(opened, stored).moves[1]!.comment, 'distant');
      assert.equal(resumeLibraryReaderGame(draft, stored), draft);
      await assert.rejects(updateReaderGameInLibrary({ gameId: game.id, game: draft, store: b.store }), /game_changed/);
      assert.equal((await b.store.getGame(game.id))!.moves[0]!.comment, undefined);
    });
  });
});

describe('Lot 05D.1 bidirectional prototype', () => {
  it('creates on A, edits on B and converges in both directions', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const root = await a.store.createFolder('Tournois');
      const child = await a.store.createFolder('2026', root.id);
      const rich = await a.import(RICH_PGN, child.id, 'lyon.pgn');
      const fen = await a.import(FEN_PGN);
      assert.deepEqual((await a.pending()).map((o) => `${o.entity_kind}:${o.op_kind}`), [
        'folder:create', 'folder:create', 'game:create', 'annotation:create', 'annotation:create', 'game:create', 'annotation:create',
      ]);
      await a.sync();
      let notified = 0;
      const off = b.store.subscribeChanges(() => notified++);
      await b.sync();
      off();
      assert.ok(notified > 0);
      assert.equal((await b.ops()).length, 0);
      await same(a, b);
      const onB = (await b.store.getGame(fen.id))!;
      assert.equal(onB.initialFen, '8/5k2/8/8/8/8/4P3/4K3 w - - 0 40');
      assert.equal(onB.folderId, UNFILED_GAME_FOLDER_ID);
      assert.match((await b.store.getGame(rich.id))!.moves[15]!.comment!, /%cal Ge1e8,Rd1d7\] \[%csl Yd5/);
      await coherent(b, rich.id);

      await b.store.renameFolder(root.id, 'Compétitions');
      await b.store.renameGame(rich.id, 'Berlinoise');
      await b.store.moveGame(fen.id, root.id);
      await exchange(b, a);
      assert.equal((await a.store.getFolder(root.id))!.name, 'Compétitions');
      assert.equal((await a.store.getGame(rich.id))!.displayName, 'Berlinoise');
      assert.equal((await a.store.getGame(fen.id))!.folderId, root.id);
      await same(a, b);

      // Variation edit on B.
      const tree = libraryReaderGame((await b.store.getGame(rich.id))!);
      const trimmed = removeReaderVariation(tree, findNode(tree, 'c3', 3).id);
      const grown = playMoveOnReader(goToNode(createGameReaderState(trimmed), findNode(trimmed, 'Be7', 1).id), 'd1', 'e2').game;
      await updateReaderGameInLibrary({ gameId: rich.id, game: grown, store: b.store });
      assert.deepEqual((await b.pending()).map((o) => `${o.entity_kind}:${o.op_kind}`), ['game:update']);
      await exchange(b, a);
      const onA = libraryReaderGame((await a.store.getGame(rich.id))!);
      assert.ok(findNode(onA, 'Qe2', 1));
      assert.equal(Object.values(onA.nodesById).some((n) => n.san === 'c3'), false);
      assert.equal(parsePgn((await a.store.getGame(rich.id))!.source.rawPgn!)[0]!.headers.Annotator, 'Club');
      await coherent(a, rich.id);
      await same(a, b);

      // Comment edit on A.
      await a.store.updateGameMoveComment(rich.id, 1, 'Nouveau commentaire');
      assert.deepEqual((await a.pending()).map((o) => `${o.entity_kind}:${o.op_kind}`), ['annotation:update']);
      await exchange(a, b);
      assert.equal((await b.store.getGame(rich.id))!.moves[0]!.comment, 'Nouveau commentaire');
      await coherent(b, rich.id);
      await b.store.updateGameMoveComment(rich.id, 1, '');
      await exchange(b, a);
      assert.equal((await a.store.getGame(rich.id))!.moves[0]!.comment, undefined);
      await coherent(a, rich.id);
      await same(a, b);

      // Deletion.
      await b.store.deleteGame(fen.id);
      await exchange(b, a);
      assert.equal(await a.store.getGame(fen.id), null);
      await a.store.deleteFolder(root.id);
      await exchange(a, b);
      assert.equal(await b.store.getFolder(root.id), null);
      assert.equal((await b.store.listGames()).length, 0);
      await same(a, b);

      // No loop.
      const head = w.server.space(USER_A, 'preview')!.head;
      const before = w.server.calls.length;
      for (let i = 0; i < 3; i++) await exchange(a, b);
      assert.equal(w.server.space(USER_A, 'preview')!.head, head);
      assert.deepEqual([...new Set(w.server.calls.slice(before))], ['open']);
      assert.equal((await a.pending()).length + (await b.pending()).length, 0);
    });
  });

  it('applies children that arrive before their parents', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const parent = await a.store.createFolder('Parent');
      const child = await a.store.createFolder('Enfant', parent.id);
      const game = await a.import(RICH_PGN, child.id);
      await a.sync();
      await a.store.renameFolder(parent.id, 'Parent renommé');
      await a.store.renameGame(game.id, 'Renommée');
      await a.sync();
      await b.sync({ pageSize: 1 });
      await same(a, b);
      const c = await w.device();
      await c.sync({ pageSize: 1, initialPublication: 'grant' });
      await same(a, c);
    });
  });

  it('publishes offline work after reconnection', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const base = a.transport;
      const offline = async () => {
        throw new SyncTransportError('unavailable');
      };
      a.use({ open: offline, push: offline, lookup: offline, pull: offline, snapshot: offline, completeReconcile: offline, content: offline });
      const game = await a.import(RICH_PGN);
      await a.store.renameGame(game.id, 'Hors ligne');
      await assert.rejects(a.sync(), /unavailable/);
      assert.equal((await a.pending()).length, 3);
      await a.restart();
      a.use(base);
      await exchange(a, b);
      assert.equal((await b.store.getGame(game.id))!.displayName, 'Hors ligne');
      await same(a, b);
    });
  });

  it('keeps an edit made while a push is in flight', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const game = await a.import(PLAIN_PGN);
      const base = a.transport;
      let once = true;
      a.use({
        ...base,
        push: async (r) => {
          const res = await base.push(r);
          if (once) {
            once = false;
            await a.store.renameGame(game.id, 'Pendant envoi');
          }
          return res;
        },
      });
      await a.sync();
      await exchange(a, b);
      assert.equal((await b.store.getGame(game.id))!.displayName, 'Pendant envoi');
      assert.equal(w.server.entity(USER_A, 'preview', 'game', game.id)!.revision, 2);
    });
  });

  it('does not apply twice after a lost acknowledgement', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const game = await a.import(RICH_PGN);
      w.server.fault({ method: 'push', when: 'after' });
      await assert.rejects(a.sync(), /unavailable/);
      await a.restart();
      await exchange(a, b);
      assert.equal(w.server.entity(USER_A, 'preview', 'game', game.id)!.revision, 1);
      assert.equal(w.server.space(USER_A, 'preview')!.head, 3);
      await same(a, b);
    });
  });

  it('resumes deterministically after an interrupted pull', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const folder = await a.store.createFolder('F');
      await a.import(RICH_PGN, folder.id);
      await a.import(FEN_PGN, folder.id);
      await a.import(PLAIN_PGN);
      await a.sync();
      const base = b.transport;
      let pulls = 0;
      b.use({
        ...base,
        pull: async (r) => {
          if (++pulls === 3) throw new SyncTransportError('unavailable');
          return base.pull(r);
        },
      });
      await assert.rejects(b.sync({ pageSize: 1 }), /unavailable/);
      await b.restart();
      b.use(base);
      await b.sync({ pageSize: 1 });
      await same(a, b);
      assert.equal((await b.ops()).length, 0);
    });
  });

  it('rolls back a failed remote application', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      await a.import(RICH_PGN);
      await a.sync();
      const adapter = new LibrarySyncAdapter(b.owner);
      const apply = adapter.apply.bind(adapter);
      adapter.apply = async (db, e) => {
        await apply(db, e);
        if (e.entityKind === 'annotation') throw new Error('boom');
      };
      const { runSyncCycle } = await import('../sync/remote/session.ts');
      await assert.rejects(runSyncCycle({ db: b.db, ownerId: b.owner, transport: b.transport, adapter, harness: true }), /boom/);
      assert.equal((await b.store.listGames()).length, 0);
      await b.sync();
      await same(a, b);
    });
  });

  it('detects conflicts and keeps both contents', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const game = await a.import(RICH_PGN);
      const other = await a.import(PLAIN_PGN);
      await exchange(a, b);
      await a.store.updateGameMoveComment(game.id, 1, 'Version A');
      await b.store.updateGameMoveComment(game.id, 1, 'Version B');
      await a.store.deleteGame(other.id);
      await b.store.renameGame(other.id, 'Gardée par B');
      await a.sync();
      const report = await b.sync();
      assert.equal(report.conflicts, 2);
      const notes = (await listSyncConflictVersions(b.db, b.owner, 'annotation', `${game.id}:1`)).map((v) => v.payload).join('\n');
      assert.match(notes, /Version A/);
      assert.match(notes, /Version B/);
      assert.equal((await b.store.getGame(other.id))!.displayName, 'Gardée par B');
      const games = await listSyncConflictVersions(b.db, b.owner, 'game', other.id);
      assert.ok(games.some((v) => v.op_kind === 'delete'));
      assert.ok(games.some((v) => v.payload.includes('Gardée par B')));
    });
  });

  it('keeps a locally edited comment when the game is deleted remotely', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const game = await a.import(RICH_PGN);
      await exchange(a, b);
      await b.store.updateGameMoveComment(game.id, 1, 'À conserver');
      await a.store.deleteGame(game.id);
      await a.sync();
      await b.sync();
      assert.equal((await b.store.getGame(game.id))!.moves[0]!.comment, 'À conserver');
      assert.ok((await b.conflicts()).length > 0);
    });
  });

  it('merges an existing library on first connection after consent', async () => {
    await world(async (w) => {
      const a = await w.device(USER_A, false);
      const b = await w.device(USER_A, false);
      const fa = await a.store.createFolder('A');
      await a.import(RICH_PGN, fa.id);
      await b.import(FEN_PGN);
      await armLocalSyncFoundation(a.db);
      await armLocalSyncFoundation(b.db);
      const waiting = await a.sync({});
      assert.equal(waiting.awaitingConfirmation, 4);
      assert.equal(w.server.entities(USER_A, 'preview').length, 0);
      assert.equal((await a.sync()).seeded, 4);
      const report = await b.sync();
      assert.equal(report.seeded, 2);
      await a.sync();
      await same(a, b);
      const empty = await w.device();
      const fresh = await empty.sync({});
      assert.equal(fresh.awaitingConfirmation, 0);
      assert.equal(fresh.pushed, 0);
      await same(a, empty);
    });
  });

  it('returns to the current state after restoring an old backup', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const game = await a.import(RICH_PGN);
      await exchange(a, b);
      const backup = join(w.dir, 'backup.db');
      await a.db.close();
      await copyFile(a.path, backup);
      a.db = NodeOpeningsSqlDatabase.open(a.path);
      await a.restart();
      await b.store.renameGame(game.id, 'Après sauvegarde');
      await b.store.updateGameMoveComment(game.id, 1, 'Récent');
      const added = await b.import(PLAIN_PGN);
      await exchange(b, a);
      const head = w.server.space(USER_A, 'preview')!.head;
      const preserved = await captureSyncStateBeforeRestore(a.db);
      await a.db.close();
      await copyFile(backup, a.path);
      a.db = NodeOpeningsSqlDatabase.open(a.path);
      await reconcileSyncStateAfterRestore(a.db, preserved);
      await a.restart();
      const report = await a.sync();
      assert.equal(report.mode, 'restore');
      assert.equal(report.pushed, 0);
      assert.equal(w.server.space(USER_A, 'preview')!.head, head);
      assert.ok(await a.store.getGame(added.id));
      await same(a, b);
    });
  });

  it('isolates accounts and drops responses after an account switch', async () => {
    await world(async (w) => {
      const a = await w.device(USER_A);
      const other = await w.device(USER_B);
      await a.import(RICH_PGN);
      await a.sync();
      await other.sync();
      assert.equal((await other.store.listGames()).length, 0);
      await assert.rejects(new LibrarySyncAdapter(other.owner).list(a.db), /owner_mismatch/);
      await assert.rejects(new LibrarySyncClient({ db: a.db, ownerId: other.owner, transport: w.server.transport(USER_B) }).sync(), /owner_mismatch/);
      const crossed = new LibrarySyncClient({ db: a.db, ownerId: a.owner, transport: w.server.transport(USER_B) });
      await assert.rejects(crossed.sync(), /owner_mismatch/);

      // The product owner session: switching accounts while a request is in flight.
      const path = join(w.dir, 'session.db');
      const owner = ownerIdFromSupabaseUser(USER_A);
      const seed = NodeOpeningsSqlDatabase.open(path);
      const space = await createAccountSpace(seed, owner, 'space-session');
      await armLocalSyncFoundation(seed);
      await seed.close();
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(path));
      admitGuestAccessForTests(space);
      try {
        const session = requireActiveOwnerSession();
        const store = createGuestGameLibraryStore(session) as GuestLibraryStore;
        const db = await acquireGuestDatabase(session);
        const base = w.server.transport(USER_A);
        const switching: SyncTransport = {
          ...base,
          snapshot: async (r) => {
            const res = await base.snapshot(r);
            admitGuestAccessForTests({ ...space, owner: other.owner, spaceId: other.space });
            return res;
          },
        };
        const client = new LibrarySyncClient({ db, ownerId: owner, transport: switching, session });
        await assert.rejects(client.sync(), /stale_session/);
        await assert.rejects(store.listGames(), /stale_session/);
      } finally {
        await closeGuestDatabaseForTests();
        setGuestDatabaseOpenerForTests(null);
        admitGuestAccessForTests(null);
      }
      const check = NodeOpeningsSqlDatabase.open(path);
      assert.equal(Number((await check.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM games'))!.n), 0);
      await check.close();
    });
  });

  it('works through the product owner session', async () => {
    await world(async (w) => {
      const a = await w.device();
      const game = await a.import(RICH_PGN);
      await a.sync();
      const path = join(w.dir, 'product.db');
      const owner = ownerIdFromSupabaseUser(USER_A);
      const seed = NodeOpeningsSqlDatabase.open(path);
      const space = await createAccountSpace(seed, owner, 'space-product');
      await armLocalSyncFoundation(seed);
      await seed.close();
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(path));
      admitGuestAccessForTests(space);
      try {
        const session = requireActiveOwnerSession();
        const store = createGuestGameLibraryStore(session) as GuestLibraryStore;
        let seen = 0;
        const off = store.subscribeChanges(() => seen++);
        const client = new LibrarySyncClient({ db: await acquireGuestDatabase(session), ownerId: owner, transport: w.server.transport(USER_A), session });
        await client.sync();
        off();
        assert.ok(seen > 0);
        assert.equal((await store.getGame(game.id))!.headers.white, 'Durand, Léa');
        await store.updateGameMoveComment(game.id, 3, 'Depuis la session');
        await client.sync();
        await a.sync();
        assert.equal((await a.store.getGame(game.id))!.moves[2]!.comment, 'Depuis la session');
      } finally {
        await closeGuestDatabaseForTests();
        setGuestDatabaseOpenerForTests(null);
        admitGuestAccessForTests(null);
      }
    });
  });

  it('publishes only the isolated change', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const games = [];
      for (let i = 0; i < 20; i++) games.push(await a.import(PLAIN_PGN.replace('Rapide', `Rapide ${i}`)));
      await exchange(a, b);
      await a.store.renameGame(games[7]!.id, 'Seule');
      const sent = await a.sync();
      const received = await b.sync();
      assert.equal(sent.pushed, 1);
      assert.equal(received.pulled, 1);
      assert.equal(received.pushed, 0);
    });
  });

  it('isolates a local entity that cannot be encoded and publishes the others', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const odd = await a.import(PLAIN_PGN);
      await a.db.run("UPDATE games SET headers_json = '{\"white\":\"A\",\"ratio\":0.5}' WHERE id = ?", [odd.id]);
      await a.store.renameGame(odd.id, 'Impubliable');
      const fine = await a.import(FEN_PGN);
      const report = await a.sync();
      assert.equal(report.rejected, 1);
      await b.sync();
      assert.ok(await b.store.getGame(fine.id));
      assert.equal(await b.store.getGame(odd.id), null);
      assert.equal((await a.store.getGame(odd.id))!.displayName, 'Impubliable');
    });
  });

  it('preserves unknown stored fields', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const game = await a.import(PLAIN_PGN);
      const moves = game.moves.map((m, i) => (i === 0 ? { ...m, custom: { k: [1, 'x'] } } : m));
      await a.db.run("UPDATE games SET moves_json = ?, platform = 'lichess', external_id = 'abc', unknown_fields_json = '{\"z\":1.5}', analysis_meta_json = '{\"hasBeenAnalyzed\":true}' WHERE id = ?", [JSON.stringify(moves), game.id]);
      await a.db.run("INSERT INTO game_annotations (workspace_id, generation, game_id, kind, payload_json, updated_at, revision) VALUES (?, 1, ?, 'note', '{\"t\":1}', 5, 1)", [a.space, game.id]);
      await a.store.renameGame(game.id, 'Avec extras');
      await exchange(a, b);
      await same(a, b);
      const row = await b.db.getFirst<{ unknown_fields_json: string; platform: string }>('SELECT unknown_fields_json, platform FROM games WHERE id = ?', [game.id]);
      assert.deepEqual({ ...row }, { unknown_fields_json: '{"z":1.5}', platform: 'lichess' });
      const payload = decodeLibraryPayload('game', game.id, (await b.entities())[`game/${game.id}`]!) as GamePayload;
      assert.equal(encodeLibraryPayload(payload), (await a.entities())[`game/${game.id}`]);
      assert.equal(payload.extraAnnotations[0]!.kind, 'note');
    });
  });
});
