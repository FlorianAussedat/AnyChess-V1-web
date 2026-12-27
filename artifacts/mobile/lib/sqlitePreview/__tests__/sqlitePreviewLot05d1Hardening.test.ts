import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, URL } from 'node:url';
import { deserialize, serialize } from 'node:v8';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { Chess } from 'chess.js';
import { exportEnrichedPgn, formatPgnNag, serializeReaderGamePgn } from '../../analysis/exportEnrichedPgn.ts';
import { importPgnGames } from '../../gameLibrary/importPgnGames.ts';
import { readMainLineComments } from '../../gameLibrary/mainLineComments.ts';
import { libraryReaderGame, resumeLibraryReaderGame, saveReaderComment, updateReaderGameInLibrary } from '../../gameLibrary/saveReaderGameToLibrary.ts';
import { UNFILED_GAME_FOLDER_ID } from '../../gameLibrary/unfiledFolder.ts';
import { playMoveOnReader } from '../../gameReader/explorationMoves.ts';
import { createGameReaderState, goToNode } from '../../gameReader/gameReaderState.ts';
import { parseReaderPgn } from '../../gameReader/parseReaderPgn.ts';
import { mainLineNodeIds, removeReaderVariation, setReaderNodeComment } from '../../gameReader/readerEdits.ts';
import type { ReaderGame } from '../../gameReader/types.ts';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { parsePgn, type PgnMoveNode } from '../../repertoire/pgnParser.ts';
import { validateGuestSnapshot } from '../guestSnapshotValidate.ts';
import { annotationTarget } from '../sync/libraryEntities.ts';
import { listSyncConflictVersions } from '../sync/outbox.ts';
import { captureSyncStateBeforeRestore, reconcileSyncStateAfterRestore } from '../sync/restore.ts';
import { Device, FEN_PGN, PLAIN_PGN, RICH_PGN, USER_A, world, replaceLine, type World } from './lot05d1Fixture.ts';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

async function pair(w: World) {
  const a = await w.device();
  const b = await w.device();
  await a.sync();
  await b.sync();
  return { a, b };
}

async function exchange(...devices: Device[]) {
  for (let i = 0; i < 2; i++) for (const d of devices) await d.sync();
}

const reader = async (d: Device, id: string) => libraryReaderGame((await d.store.getGame(id))!);

async function extend(d: Device, id: string, from: string, to: string) {
  const tree = await reader(d, id);
  const last = mainLineNodeIds(tree).at(-1)!;
  const next = playMoveOnReader(goToNode(createGameReaderState(tree), last), from, to).game;
  await updateReaderGameInLibrary({ gameId: id, game: next, store: d.store });
}

function node(game: ReaderGame, san: string, depth?: number) {
  const found = Object.values(game.nodesById).find((n) => n.san === san && (depth === undefined || n.depth === depth));
  assert.ok(found, san);
  return found;
}

async function coherent(d: Device, id: string) {
  const game = (await d.store.getGame(id))!;
  const comments = game.moves.map((m) => (m.comment ?? '').trim());
  assert.deepEqual(readMainLineComments(game.source.rawPgn!), comments);
  const rows = await d.db.getAll<{ kind: string; payload_json: string }>("SELECT kind, payload_json FROM game_annotations WHERE game_id = ? AND kind LIKE 'move-comment:%'", [id]);
  const projected = new Map(rows.map((r) => [Number(r.kind.split(':')[1]), JSON.parse(r.payload_json).comment as string]));
  assert.deepEqual(comments.map((_, i) => projected.get(i + 1) ?? ''), comments);
  const tree = libraryReaderGame(game);
  assert.deepEqual(mainLineNodeIds(tree).map((n) => (tree.nodesById[n]!.comment ?? '').trim()), comments);
  assert.deepEqual(readMainLineComments(exportEnrichedPgn({ game: tree, includeEvals: false, includeBest: false })), comments);
  await validateGuestSnapshot(d.db, d.space, '1', d.owner);
}

describe('Lot 05D.1 annotation targets', () => {
  for (const order of ['B first', 'A first'] as const) {
    it(`never applies a comment to a different move (${order})`, async () => {
      await world(async (w) => {
        const { a, b } = await pair(w);
        const game = await a.import(PLAIN_PGN);
        await exchange(a, b);
        await extend(a, game.id, 'b1', 'c3');
        await extend(b, game.id, 'g1', 'f3');
        await b.store.updateGameMoveComment(game.id, 5, 'This is Nf3');
        const [first, second] = order === 'B first' ? [b, a] : [a, b];
        await exchange(first, second);
        for (let i = 0; i < 2; i++) {
          await a.restart();
          await b.restart();
          await exchange(a, b);
        }
        const onA = (await a.store.getGame(game.id))!;
        const onB = (await b.store.getGame(game.id))!;
        assert.equal(onA.moves[4]!.san, 'Nc3');
        assert.equal(onA.moves[4]!.comment, undefined);
        assert.equal(onB.moves[4]!.san, 'Nf3');
        assert.equal(onB.moves[4]!.comment, 'This is Nf3');
        assert.ok((await listSyncConflictVersions(second.db, second.owner, 'game', game.id)).length >= 2);
        const notes = [
          ...(await listSyncConflictVersions(second.db, second.owner, 'annotation', `${game.id}:5`)),
          ...(await second.pending()).filter((o) => o.entity_id === `${game.id}:5`),
        ];
        assert.ok(notes.some((n) => n.payload.includes('This is Nf3')));
        const c = await w.device();
        await c.sync();
        const onC = (await c.store.getGame(game.id))!;
        assert.equal(onC.moves[4]!.san, order === 'B first' ? 'Nf3' : 'Nc3');
        assert.equal(onC.moves[4]!.comment, order === 'B first' ? 'This is Nf3' : undefined);
        await coherent(a, game.id);
        await coherent(b, game.id);
        await coherent(c, game.id);
      });
    });
  }

  it('identifies a move by its prefix only', async () => {
    const line = ['d4', 'd5', 'c4', 'e6'];
    const t = await annotationTarget(START, line, 3);
    assert.equal(await annotationTarget(START, [...line, 'Nc3'], 3), t);
    assert.notEqual(await annotationTarget(START, ['d4', 'Nf6', 'c4'], 3), t);
    assert.notEqual(await annotationTarget(START.replace('0 1', '0 2'), line, 3), t);
    // A transposition reached through another order is another target.
    assert.notEqual(await annotationTarget(START, ['d4', 'Nf6', 'c4', 'e6'], 4), await annotationTarget(START, ['c4', 'e6', 'd4', 'Nf6'], 4));
  });

  it('applies a comment on a shared move while later moves or variations differ', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const game = await a.import(PLAIN_PGN);
      await exchange(a, b);
      await extend(a, game.id, 'b1', 'c3');
      await b.store.updateGameMoveComment(game.id, 2, 'Commun');
      await exchange(b, a);
      assert.equal((await a.store.getGame(game.id))!.moves[1]!.comment, 'Commun');
      assert.deepEqual(await a.entities(), await b.entities());
      assert.equal((await a.conflicts()).length + (await b.conflicts()).length, 0);

      const tree = await reader(a, game.id);
      const withVar = playMoveOnReader(goToNode(createGameReaderState(tree), mainLineNodeIds(tree)[0]!), 'g8', 'f6').game;
      await updateReaderGameInLibrary({ gameId: game.id, game: withVar, store: a.store });
      await b.store.updateGameMoveComment(game.id, 3, 'Pendant variante');
      await exchange(a, b);
      assert.deepEqual(await a.entities(), await b.entities());
      assert.equal((await a.conflicts()).length + (await b.conflicts()).length, 0);
      await coherent(b, game.id);
    });
  });

  it('moves annotations with a replaced or shortened main line', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const game = await a.import('1. d4 {un} d5 2. c4 {trois} e6 {quatre} *');
      await exchange(a, b);
      await replaceLine(a, game.id, '1. d4 {un} Nf6 2. c4 {trois} *');
      const ops = (await a.pending()).map((o) => `${o.entity_id.replace(game.id, 'g')}:${o.op_kind}`);
      assert.deepEqual(ops, ['g:update', 'g:3:update', 'g:4:delete']);
      await a.sync();
      await b.sync({ pageSize: 1 });
      assert.equal((await b.conflicts()).length, 0);
      assert.deepEqual(await a.entities(), await b.entities());
      const onB = (await b.store.getGame(game.id))!;
      assert.deepEqual(onB.moves.map((m) => [m.san, m.comment]), [['d4', 'un'], ['Nf6', undefined], ['c4', 'trois']]);
      await coherent(b, game.id);
      const c = await w.device();
      await c.sync({ pageSize: 1, initialPublication: 'grant' });
      assert.deepEqual(await c.entities(), await a.entities());
    });
  });

  it('keeps a comment edited on a move that the other device replaced', async () => {
    for (const flip of [false, true]) {
      await world(async (w) => {
        const { a, b } = await pair(w);
        const game = await a.import('1. d4 d5 2. c4 {avant} *');
        await exchange(a, b);
        await replaceLine(a, game.id, '1. d4 Nf6 2. Nc3 *');
        await b.store.updateGameMoveComment(game.id, 3, 'modifié');
        const [first, second] = flip ? [b, a] : [a, b];
        await exchange(first, second);
        await a.restart();
        await b.restart();
        await exchange(a, b);
        const onA = (await a.store.getGame(game.id))!;
        const onB = (await b.store.getGame(game.id))!;
        assert.equal(onA.moves[2]!.san, 'Nc3');
        assert.equal(onA.moves[2]!.comment, undefined);
        assert.equal(onB.moves[2]!.san, 'c4');
        assert.equal(onB.moves[2]!.comment, 'modifié');
        assert.ok((await second.conflicts()).length > 0);
        await coherent(a, game.id);
        await coherent(b, game.id);
      });
    }
  });
});

/** Independent reading of a PGN tree for semantic comparison. */
function semantic(pgn: string) {
  const [g] = parsePgn(pgn);
  const walk = (n: PgnMoveNode | null): unknown[] => {
    const out: unknown[] = [];
    for (let at = n; at; at = at.next) {
      out.push({ san: at.san, nags: at.nags, before: at.commentBefore ?? '', after: at.comment ?? '', vars: at.variations.map(walk) });
    }
    return out;
  };
  return { headers: g!.headers, tree: walk(g!.root) };
}

const FULL_PGN = `[Event "Coupe \\"A\\""]
[Site "Paris"]
[Date "2026.10.01"]
[Round "2"]
[White "Alice"]
[Black "Bob"]
[Result "0-1"]
[WhiteElo "1900"]
[BlackElo "1950"]
[ECO "B20"]
[Opening "Sicilian"]
[Variation "Open"]
[TimeControl "600+5"]
[Annotator "Moi"]
[Board "4"]

{ Introduction } 1. e4! { [%clk 0:09:58] [%eval 0.30] Début } c5? 2. Nf3!! d6?? 3. d4!? cxd4?!
( { Avant variante } 3... Nf6 $7 $14 { [%cal Gf6e4] [%csl Re4] } 4. Nc3 (4. e5 dxe5) cxd4)
4. Nxd4 $1 $10 Nf6 0-1
`;

describe('Lot 05D.1 PGN fidelity', () => {
  it('writes NAGs once', () => {
    assert.equal(formatPgnNag('$1'), '$1');
    assert.equal(formatPgnNag('14'), '$14');
    assert.equal(formatPgnNag('$$3'), '$3');
    assert.equal(formatPgnNag('!?'), '$5');
    const parsed = parseReaderPgn(RICH_PGN);
    assert.ok(parsed.ok);
    const out = serializeReaderGamePgn(parsed.game);
    assert.doesNotMatch(out, /\$\$/);
    assert.match(out, /e5 \$1 /);
  });

  it('keeps PGN semantics across save, sync, export and reimport cycles', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const original = semantic(FULL_PGN);
      const game = await a.import(FULL_PGN);
      assert.deepEqual(semantic(game.source.rawPgn!), original);
      let owner = a;
      for (let cycle = 0; cycle < 3; cycle++) {
        const tree = await reader(owner, game.id);
        const target = node(tree, 'dxe5', 2);
        await saveReaderComment({ gameId: game.id, game: tree, nodeId: target.id, comment: `cycle ${cycle}`, store: owner.store });
        await exchange(a, b);
        owner = owner === a ? b : a;
      }
      const stored = (await owner.store.getGame(game.id))!;
      const raw = stored.source.rawPgn!;
      assert.doesNotMatch(raw, /\$\$/);
      const after = semantic(raw);
      assert.deepEqual(after.headers, original.headers);
      const strip = (x: unknown) => JSON.parse(JSON.stringify(x).replace(/"after":"cycle \d"/g, '"after":""'));
      assert.deepEqual(strip(after.tree), original.tree);
      assert.deepEqual(stored.moves.map((m) => m.nags ?? []), [['$1'], ['$2'], ['$3'], ['$4'], ['$5'], ['$6'], ['$1', '$10'], []]);
      assert.equal(stored.moves[0]!.clock, '0:09:58');

      const exported = exportEnrichedPgn({ game: libraryReaderGame(stored), includeEvals: false, includeBest: false });
      assert.doesNotMatch(exported, /\$\$/);
      assert.deepEqual(strip(semantic(exported).tree), original.tree);
      const again = importPgnGames(exported).imported[0]!;
      const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
      assert.deepEqual(plain(again.moves), plain(stored.moves));
      assert.deepEqual(plain(again.headers), plain(stored.headers));

      // Independent check of the main line with chess.js.
      const chess = new Chess();
      let main = raw.replace(/^\[Event .*$/m, '');
      while (/\([^()]*\)/.test(main)) main = main.replace(/\([^()]*\)/g, '');
      chess.loadPgn(main);
      assert.deepEqual(chess.history(), stored.moves.map((m) => m.san));
      assert.equal(chess.getHeaders().Result, '0-1');
      await coherent(owner, game.id);
    });
  });

  it('keeps custom starts and movetext-only results', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const fen = await a.import(FEN_PGN);
      const tree = await reader(a, fen.id);
      await updateReaderGameInLibrary({ gameId: fen.id, game: removeReaderVariation(tree, node(tree, 'Kf6', 1).id), store: a.store });
      const bare = await a.import('1. f3 e5 2. g4 Qh4# 0-1');
      const bareTree = await reader(a, bare.id);
      const grown = playMoveOnReader(goToNode(createGameReaderState(bareTree), mainLineNodeIds(bareTree)[0]!), 'd7', 'd5').game;
      await updateReaderGameInLibrary({ gameId: bare.id, game: grown, store: a.store });
      await exchange(a, b);
      const storedFen = (await b.store.getGame(fen.id))!;
      assert.equal(storedFen.initialFen, fen.initialFen);
      assert.equal(storedFen.hasVariations, false);
      const chess = new Chess();
      chess.loadPgn(storedFen.source.rawPgn!);
      assert.deepEqual(chess.history(), ['Kd2', 'Ke6', 'Kd3']);
      assert.match((await b.store.getGame(bare.id))!.source.rawPgn!, /0-1\s*$/);
      await coherent(b, fen.id);
      await coherent(b, bare.id);
    });
  });
});

describe('Lot 05D.1 derived comment fields', () => {
  it('keeps clock and commands consistent without rewriting the game', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const game = await a.import(RICH_PGN);
      await exchange(a, b);
      const steps: Array<[string, string | undefined]> = [
        ['[%clk 0:43:01] TEST', '0:43:01'],
        ['[%eval 0.50] [%cal Ge2e4] [%csl Rd5] [%clk 0:40:00] Suite', '0:40:00'],
        ['[%eval #3] Sans pendule', undefined],
        ['[%clk 0:10:00]', '0:10:00'],
        ['', undefined],
      ];
      for (const [text, clock] of steps) {
        await a.store.updateGameMoveComment(game.id, 1, text);
        assert.deepEqual((await a.pending()).map((o) => o.entity_kind), ['annotation']);
        await exchange(a, b);
        for (const d of [a, b]) {
          const move = (await d.store.getGame(game.id))!.moves[0]!;
          assert.equal(move.comment ?? '', text);
          assert.equal(move.clock, clock);
          await coherent(d, game.id);
        }
      }
      const tree = await reader(b, game.id);
      await saveReaderComment({ gameId: game.id, game: tree, nodeId: mainLineNodeIds(tree)[0]!, comment: '[%clk 0:05:00] Lecteur', store: b.store });
      assert.deepEqual((await b.pending()).map((o) => o.entity_kind), ['annotation']);
      await exchange(b, a);
      assert.equal((await a.store.getGame(game.id))!.moves[0]!.clock, '0:05:00');
      const t2 = await reader(a, game.id);
      await updateReaderGameInLibrary({ gameId: game.id, game: removeReaderVariation(t2, node(t2, 'c3', 3).id), store: a.store });
      assert.deepEqual((await a.pending()).map((o) => o.entity_kind), ['game']);
      assert.equal((await a.store.getGame(game.id))!.moves[0]!.clock, '0:05:00');
    });
  });
});

describe('Lot 05D.1 interactions', () => {
  it('keeps a comment made while its game is being sent', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const game = await a.import(PLAIN_PGN);
      await exchange(a, b);
      await extend(a, game.id, 'b1', 'c3');
      const base = a.transport;
      let once = true;
      a.use({
        ...base,
        push: async (r) => {
          const res = await base.push(r);
          if (once) {
            once = false;
            await a.store.updateGameMoveComment(game.id, 5, 'En vol');
            await extend(a, game.id, 'g8', 'f6');
          }
          return res;
        },
      });
      await a.sync();
      await exchange(a, b);
      assert.equal((await b.store.getGame(game.id))!.moves[4]!.comment, 'En vol');
      assert.deepEqual(await a.entities(), await b.entities());
    });
  });

  it('handles rename against delete and move against folder delete', async () => {
    for (const flip of [false, true]) {
      await world(async (w) => {
        const { a, b } = await pair(w);
        const f1 = await a.store.createFolder('Un');
        const f2 = await a.store.createFolder('Deux');
        const g1 = await a.import(PLAIN_PGN, f1.id);
        const g2 = await a.import(RICH_PGN, f1.id);
        await exchange(a, b);
        await a.store.renameGame(g1.id, 'Renommée');
        await b.store.deleteGame(g1.id);
        await a.store.moveGame(g2.id, f2.id);
        await b.store.deleteFolder(f2.id);
        await exchange(...(flip ? [b, a] : [a, b]));
        await a.restart();
        await b.restart();
        await exchange(a, b);
        assert.equal((await a.store.getGame(g1.id))!.displayName, 'Renommée');
        assert.equal((await a.store.getGame(g2.id))!.folderId, f2.id);
        assert.ok(await a.store.getFolder(f2.id));
        for (const d of [a, b]) await validateGuestSnapshot(d.db, d.space, '1', d.owner);
        assert.ok((await a.conflicts()).length + (await b.conflicts()).length > 0);
      });
    }
  });

  it('moves games out of a deleted folder on both devices', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const f = await a.store.createFolder('F');
      const g = await a.import(PLAIN_PGN, f.id);
      await exchange(a, b);
      await a.store.deleteFolder(f.id, { deleteContents: false });
      const report = await a.sync();
      assert.equal(report.conflicts, 0);
      await b.sync({ pageSize: 1 });
      assert.equal((await b.store.getGame(g.id))!.folderId, UNFILED_GAME_FOLDER_ID);
      assert.equal(await b.store.getFolder(f.id), null);
    });
  });

  it('preserves a comment edited around a restore', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const game = await a.import(RICH_PGN);
      await exchange(a, b);
      const backup = join(w.dir, 'backup.db');
      await a.db.close();
      await copyFile(a.path, backup);
      a.db = NodeOpeningsSqlDatabase.open(a.path);
      await a.restart();
      await a.store.updateGameMoveComment(game.id, 1, 'Avant restauration');
      const preserved = await captureSyncStateBeforeRestore(a.db);
      await a.db.close();
      await copyFile(backup, a.path);
      a.db = NodeOpeningsSqlDatabase.open(a.path);
      await reconcileSyncStateAfterRestore(a.db, preserved);
      await a.restart();
      await a.store.updateGameMoveComment(game.id, 2, 'Après restauration');
      await exchange(a, b);
      const kept = (await a.conflicts()).map((c) => c.payload).join('\n');
      assert.match(kept, /Avant restauration/);
      const onA = (await a.store.getGame(game.id))!;
      assert.equal(onA.moves[1]!.comment, 'Après restauration');
      await coherent(a, game.id);
    });
  });

  it('keeps unsaved reader edits across reopening', async () => {
    await world(async (w) => {
      const { a, b } = await pair(w);
      const game = await a.import(RICH_PGN);
      await exchange(a, b);
      const opened = await reader(a, game.id);
      const draft = setReaderNodeComment(opened, mainLineNodeIds(opened)[2]!, 'Brouillon');
      assert.equal(resumeLibraryReaderGame(draft, (await a.store.getGame(game.id))!), draft);
      await b.store.renameGame(game.id, 'Autre nom');
      await exchange(b, a);
      const resumed = resumeLibraryReaderGame(draft, (await a.store.getGame(game.id))!);
      assert.equal(resumed, draft);
      await updateReaderGameInLibrary({ gameId: game.id, game: resumed, store: a.store });
      const stored = (await a.store.getGame(game.id))!;
      assert.equal(stored.displayName, 'Autre nom');
      assert.equal(stored.moves[2]!.comment, 'Brouillon');
    });
  });

  it('keeps independent duplicates side by side', async () => {
    await world(async (w) => {
      const a = await w.device();
      const b = await w.device();
      const fa = await a.store.createFolder('Même');
      const fb = await b.store.createFolder('Même');
      const ga = await a.import(RICH_PGN, fa.id);
      const gb = await b.import(RICH_PGN, fb.id);
      await b.store.updateGameMoveComment(gb.id, 1, 'Copie B');
      await exchange(a, b);
      const games = await a.store.listGames();
      assert.equal(games.length, 2);
      assert.equal(games[0]!.fingerprint, games[1]!.fingerprint);
      assert.equal((await a.store.getGame(gb.id))!.moves[0]!.comment, 'Copie B');
      assert.notEqual((await b.store.getGame(ga.id))!.moves[0]!.comment, 'Copie B');
      assert.equal((await a.store.listFolders()).filter((f) => f.name === 'Même').length, 2);
      assert.equal(w.server.entities(USER_A, 'preview').filter((e) => e.entityKind === 'game').length, 2);
    });
  });
});

function annotatedLine(first: string, label: string) {
  const board = new Chess();
  board.move(first);
  for (let i = 1; i < 54; i++) {
    const moves = board.moves();
    board.move(moves[(i * 13) % moves.length]);
    board.setComment(label + (i + 1));
  }
  return board.pgn();
}

describe('Lot 05D.1 publications spanning multiple pushes', () => {
  for (const scenario of ['normal', 'lost ack', 'stop', 'quota', 'shorter', 'many', 'concurrent']) {
    it(scenario, async () => world(async (w) => {
      const { a, b } = await pair(w);
      const many = scenario === 'many';
      const shorter = scenario === 'shorter';
      const old = many ? annotatedLine('d4', 'old-') : shorter ? '1. d4 d5 {two} 2. c4 {old} e6 {four} *' : '1. d4 d5 2. c4 {old} *';
      let next = shorter ? '1. d4 Nf6 {new} *' : '1. d4 Nf6 2. Nc3 {new} *';
      if (scenario === 'quota') next = '1. d4 Nf6 2. Nc3 {new and longer} *';
      if (many) next = annotatedLine('e4', 'note-');
      const { id } = await a.import(old);
      await a.sync();
      await b.sync();
      const before = [...w.server.backup().values()][0]!.head;
      await replaceLine(a, id, next);
      const count = (await a.pending()).length;
      const c = await w.device();
      const original = a.transport;
      const options = scenario === 'normal' ? {} : { pageSize: 1 };
      let pushes = 0;
      a.use({ ...original, push: async (req) => {
        const result = await original.push(req);
        pushes++;
        if (pushes === 1) {
          assert.deepEqual(req.ops.map(o => o.entityKind), shorter ? ['game', 'annotation', 'annotation'] : ['game']);
          for (const d of [b, c]) {
            const report = await d.sync(options);
            assert.ok(report.dependencies > 0);
            assert.equal(report.conflicts, 0);
          }
          assert.equal((await b.store.getGame(id))!.moves[shorter ? 1 : 2]!.comment, shorter ? 'two' : many ? 'old-3' : 'old');
          assert.ok((await c.store.getGame(id))!.moves.every(m => !m.comment));
          if (scenario === 'lost ack') throw Error('lost ack');
          if (scenario === 'quota') w.server.quotaBytes = 0;
          if (scenario === 'concurrent') await b.store.updateGameMoveComment(id, 3, 'local');
        } else {
          assert.ok(req.ops.every(o => o.entityKind === 'annotation'));
          if (many) {
            for (const d of [b, c]) {
              const report = await d.sync(options);
              if (pushes === 2) {
                assert.ok(report.dependencies > 0);
                await d.restart();
              }
            }
          }
        }
        return result;
      } });
      if (scenario === 'stop') {
        const snapshot = join(w.dir, 'server.bin');
        await writeFile(snapshot, serialize(w.server.backup()));
        const child = spawnSync(process.execPath, [
          '--import', fileURLToPath(new URL('../../../scripts/register-tsx-loader.mjs', import.meta.url)),
          fileURLToPath(new URL('./lot05d1Crash.probe.ts', import.meta.url)), a.path, a.space, snapshot,
        ], { encoding: 'utf8' });
        assert.equal(child.status, 77, child.stderr);
        assert.deepEqual((await a.pending()).map(op => op.status), ['in_flight']);
        w.server.restore(deserialize(await readFile(snapshot)));
        for (const d of [b, c]) assert.equal((await d.sync(options)).dependencies, 1);
      } else if (scenario === 'lost ack') {
        await assert.rejects(a.sync(), /lost ack/);
      } else {
        const sent = await a.sync();
        if (scenario === 'quota') assert.equal(sent.deferred, 1);
        if (many) assert.ok(pushes >= 3);
      }
      w.server.quotaBytes = Number.MAX_SAFE_INTEGER;
      a.use(original);
      for (const d of [a, b, c]) await d.restart();
      if (scenario === 'stop' || scenario === 'quota' || scenario === 'lost ack') {
        for (const d of [b, c]) {
          const waiting = await d.sync(options);
          assert.deepEqual([waiting.dependencies, waiting.pulled, waiting.pushed], [1, 0, 0]);
        }
      }
      for (let i = 0; i < 3; i++) for (const d of [a, b, c]) await d.sync(options);
      for (const d of [a, b, c]) {
        if (scenario === 'concurrent' && d === b) {
          const move = (await b.store.getGame(id))!.moves[2]!;
          assert.equal(move.san, 'c4');
          assert.equal(move.comment, 'local');
          assert.ok((await b.conflicts()).length >= 2);
          continue;
        }
        assert.deepEqual(await d.entities(), await a.entities());
        assert.equal(serializeReaderGamePgn(await reader(d, id)), serializeReaderGamePgn(await reader(a, id)));
        assert.deepEqual(await d.pending(), []);
        assert.deepEqual(await d.conflicts(), []);
        const moves = (await d.store.getGame(id))!.moves;
        assert.equal(moves.at(-1)!.comment, many ? 'note-54' : scenario === 'quota' ? 'new and longer' : 'new');
        if (many) {
          assert.equal(moves[0]!.san, 'e4');
          assert.deepEqual(moves.slice(1).map(m => m.comment), Array.from({ length: 53 }, (_, i) => 'note-' + (i + 2)));
        } else {
          assert.equal(moves.at(-1)!.san, shorter ? 'Nf6' : 'Nc3');
        }
        await coherent(d, id);
        const idle = await d.sync(options);
        assert.deepEqual([idle.pushed, idle.pulled, idle.dependencies, idle.waiting, idle.deferred], [0, 0, 0, 0, 0]);
      }
      assert.equal([...w.server.backup().values()][0]!.head, before + count);
    }));
  }
});
