import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Chess } from 'chess.js';
import { exportEnrichedPgn } from '../../../analysis/exportEnrichedPgn.ts';
import { libraryReaderGame, saveReaderComment, saveReaderGameToLibrary, updateReaderGameInLibrary } from '../../../gameLibrary/saveReaderGameToLibrary.ts';
import { UNFILED_GAME_FOLDER_ID } from '../../../gameLibrary/unfiledFolder.ts';
import { playMoveOnReader } from '../../../gameReader/explorationMoves.ts';
import { createGameReaderState, goToNode } from '../../../gameReader/gameReaderState.ts';
import { parseReaderPgn } from '../../../gameReader/parseReaderPgn.ts';
import { mainLineNodeIds, removeReaderVariation } from '../../../gameReader/readerEdits.ts';
import { parsePgn } from '../../../repertoire/pgnParser.ts';
import { armLocalSyncFoundation } from '../../sync/outbox.ts';
import { librarySyncScope, recordFolderSync } from '../../sync/recordLibrary.ts';
import { FEN_PGN, PLAIN_PGN, replaceLine, RICH_PGN, type Device } from '../lot05d1Fixture.ts';
import { assertIdle, code, converged, localWorld, pgn, settle, trio } from './fixture.ts';
import { entities, entity, space } from './stack.ts';

/** The product has no folder move yet. This records one the way the store records folder changes. */
async function moveFolder(d: Device, id: string, parentId: string | null) {
  await d.db.withTransaction(async (tx) => {
    await tx.run('UPDATE game_folders SET parent_id = ?, updated_at = ?, revision = revision + 1 WHERE id = ?', [parentId, Date.now(), id]);
    await recordFolderSync(tx, await librarySyncScope(tx, d.owner, d.space, 1), id, 'move');
  });
}

async function importMany(d: Device, n: number, offset = 0, comment = '') {
  const text = Array.from({ length: n }, (_, i) => pgn(offset + i, comment)).join('\n');
  const result = await d.store.importPgnText(text, 'lot.pgn');
  assert.equal(result.imported.length, n);
  return result.imported.map((g) => g.id);
}

const reader = async (d: Device, id: string) => libraryReaderGame((await d.store.getGame(id))!);

describe('05D.2A three-installation convergence', () => {
  it('publishes a preexisting library only after explicit consent', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const a = await w.install(account, { armed: false });
      const b = await w.install(account, { armed: false });
      const c = await w.install(account);
      const fa = await a.store.createFolder('Chez A');
      const ga = await a.import(RICH_PGN, fa.id);
      const gb = await b.import(FEN_PGN);
      await armLocalSyncFoundation(a.db);
      await armLocalSyncFoundation(b.db);

      const asked = await a.sync({});
      assert.equal(asked.consent, 'pending');
      assert.equal(asked.awaitingConfirmation, 4);
      assert.equal((await a.sync({ initialPublication: 'defer' })).pushed, 0);
      await a.restart();
      assert.equal((await a.sync({})).pushed, 0);
      assert.equal(space(account.id)!.head, 0);

      const empty = await c.sync({});
      assert.equal(empty.consent, 'completed');
      assert.equal(empty.pushed, 0);

      assert.equal((await a.sync({ initialPublication: 'grant' })).seeded, 4);
      const fromB = await b.sync({});
      assert.equal(fromB.pushed, 0);
      assert.ok(await b.store.getGame(ga.id));
      assert.equal(entity(account.id, 'game', gb.id), null);
      await b.sync({ initialPublication: 'grant' });
      await settle([a, b, c]);
      await converged([a, b, c]);
      assert.equal((await c.store.listGames()).length, 2);
    });
  });

  it('starts from an empty library', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const all = [await w.install(account), await w.install(account), await w.install(account)];
      for (const d of all) {
        const r = await d.sync({});
        assert.equal(r.mode, 'initial');
        assert.equal(r.consent, 'completed');
        assert.equal(r.verification, 'complete');
      }
      assert.equal(space(account.id)!.head, 0);
      await converged(all);
    });
  });

  it('converges folder and game operations from every installation', async () => {
    await localWorld(async (w) => {
      const { account, a, b, c, all } = await trio(w);
      const root = await a.store.createFolder('Racine');
      const child = await a.store.createFolder('Enfant', root.id);
      const other = await b.store.createFolder('Autre');
      await settle(all);
      await b.store.renameFolder(child.id, 'Enfant renommé');
      await settle(all);
      await moveFolder(c, child.id, other.id);
      await settle(all);
      assert.equal((await a.store.getFolder(child.id))!.parentId, other.id);
      assert.equal((await b.store.getFolder(child.id))!.name, 'Enfant renommé');

      const parsed = parseReaderPgn(PLAIN_PGN);
      assert.ok(parsed.ok);
      const saved = (await saveReaderGameToLibrary({ game: parsed.game, store: c.store }))!;
      await settle(all);
      await a.store.renameGame(saved.id, 'Créée par C');
      await settle(all);
      await b.store.moveGame(saved.id, child.id);
      await settle(all);
      const tree = await reader(a, saved.id);
      const grown = playMoveOnReader(goToNode(createGameReaderState(tree), mainLineNodeIds(tree).at(-1)!), 'b1', 'c3').game;
      await updateReaderGameInLibrary({ gameId: saved.id, game: grown, store: a.store });
      await settle(all);
      assert.equal((await c.store.getGame(saved.id))!.moves.at(-1)!.san, 'Nc3');
      assert.equal((await c.store.getGame(saved.id))!.folderId, child.id);

      // Delete and recreate an annotation, then delete and reimport a game.
      await b.store.updateGameMoveComment(saved.id, 1, 'un');
      await settle(all);
      await c.store.updateGameMoveComment(saved.id, 1, '');
      await settle(all);
      assert.equal(entity(account.id, 'annotation', `${saved.id}:1`)!.deleted, true);
      await a.store.updateGameMoveComment(saved.id, 1, 'deux');
      await settle(all);
      assert.equal((await b.store.getGame(saved.id))!.moves[0]!.comment, 'deux');
      const g = await a.import(FEN_PGN);
      await settle(all);
      await b.store.deleteGame(g.id);
      await settle(all);
      assert.equal(await c.store.getGame(g.id), null);
      const again = await c.import(FEN_PGN);
      assert.notEqual(again.id, g.id);
      await settle(all);
      await a.store.deleteFolder(other.id, { deleteContents: false });
      await settle(all, { pageSize: 2 });
      assert.equal((await b.store.getGame(saved.id))!.folderId, UNFILED_GAME_FOLDER_ID);
      await converged(all);
    });
  });

  it('carries a complex PGN with annotations, NAGs, clocks, variations and headers', async () => {
    await localWorld(async (w) => {
      const { a, b, c, all } = await trio(w);
      const complex = `[Event "Coupe \\"A\\""]
[Site "Paris"]
[Date "2026.10.01"]
[Round "2"]
[White "Alice"]
[Black "Bob"]
[Result "0-1"]
[WhiteElo "1900"]
[BlackElo "1950"]
[ECO "B20"]
[TimeControl "600+5"]
[Annotator "Moi"]
[Board "4"]

{ Introduction } 1. e4! { [%clk 0:09:58] [%eval 0.30] Début } c5? 2. Nf3!! d6?? 3. d4!? cxd4?!
( { Avant variante } 3... Nf6 $7 $14 { [%cal Gf6e4] [%csl Re4] } 4. Nc3 (4. e5 dxe5) cxd4)
4. Nxd4 $1 $10 Nf6 { [%clk 0:08:00] } 0-1
`;
      const ids = (await a.store.importPgnText(`${complex}\n${RICH_PGN}\n${FEN_PGN}`, 'multi.pgn')).imported.map((g) => g.id);
      assert.equal(ids.length, 3);
      await settle(all);
      await converged(all);
      const onC = (await c.store.getGame(ids[0]!))!;
      assert.deepEqual(onC.moves.map((m) => m.nags ?? []), [['$1'], ['$2'], ['$3'], ['$4'], ['$5'], ['$6'], ['$1', '$10'], []]);
      assert.equal(onC.moves[0]!.clock, '0:09:58');
      assert.equal(onC.moves[7]!.clock, '0:08:00');
      assert.equal(onC.hasVariations, true);
      const headers = parsePgn(onC.source.rawPgn!)[0]!.headers;
      assert.equal(headers.Board, '4');
      assert.equal(headers.Annotator, 'Moi');
      assert.equal(onC.headers.whiteElo, '1900');

      const tree = await reader(b, ids[0]!);
      const variation = Object.values(tree.nodesById).find((n) => n.san === 'dxe5')!;
      await saveReaderComment({ gameId: ids[0]!, game: tree, nodeId: variation.id, comment: 'Variante annotée', store: b.store });
      await settle(all);
      await c.store.updateGameMoveComment(ids[0]!, 1, '[%clk 0:09:00] Nouveau');
      await settle(all);
      const rich = await reader(c, ids[1]!);
      await updateReaderGameInLibrary({ gameId: ids[1]!, game: removeReaderVariation(rich, Object.values(rich.nodesById).find((n) => n.san === 'c3')!.id), store: c.store });
      await settle(all);
      await converged(all);
      const exported = exportEnrichedPgn({ game: await reader(a, ids[0]!), includeEvals: false, includeBest: false });
      assert.match(exported, /Variante annotée/);
      assert.match(exported, /\[%clk 0:09:00\]/);
      assert.doesNotMatch(exported, /\$\$/);
    });
  });

  it('merges offline edits and simultaneous independent edits', async () => {
    await localWorld(async (w) => {
      const { a, b, c, all } = await trio(w);
      const [g1, g2, g3] = await importMany(a, 3);
      await settle(all);
      for (const d of all) d.proxy.offline = true;
      await a.store.renameGame(g1!, 'A');
      await b.store.updateGameMoveComment(g2!, 1, 'B');
      await c.store.createFolder('C');
      for (const d of all) {
        await assert.rejects(d.sync({}), code('unavailable'));
        await d.restart();
        d.proxy.offline = false;
      }
      await Promise.all(all.map((d) => d.sync({})));
      await Promise.all(all.map((d) => d.sync({})));
      await settle(all);
      await converged(all);
      assert.equal((await c.store.getGame(g1!))!.displayName, 'A');
      assert.equal((await a.store.getGame(g2!))!.moves[0]!.comment, 'B');
      assert.ok(await b.store.getGame(g3!));
    });
  });

  it('publishes more than 50 operations in batches and reads single-row pages', async () => {
    await localWorld(async (w) => {
      const { account, a, b, c, all } = await trio(w);
      await importMany(a, 60, 0, 'note');
      assert.equal((await a.pending()).length, 120);
      a.meter.reset();
      const sent = await a.sync({});
      assert.equal(sent.pushed, 120);
      assert.equal(a.meter.calls.filter((x) => x.rpc.endsWith('push')).length, 4);
      assert.equal((await b.sync({ pageSize: 1 })).pulled, 120);
      assert.equal((await c.sync({ pageSize: 7 })).pulled, 120);
      const d = await w.install(account);
      await d.sync({ pageSize: 3 });
      await converged([...all, d]);
    });
  });

  it('applies dependencies received out of order', async () => {
    await localWorld(async (w) => {
      const { account, a, b, c, all } = await trio(w);
      const top = await a.store.createFolder('Haut');
      const mid = await a.store.createFolder('Milieu', top.id);
      const low = await a.store.createFolder('Bas', mid.id);
      const game = await a.import(RICH_PGN, low.id);
      await a.sync({});
      // Touching parents after their children moves them later in the change log.
      await a.store.renameGame(game.id, 'Partie');
      await a.sync({});
      await a.store.renameFolder(low.id, 'Bas 2');
      await a.sync({});
      await a.store.renameFolder(mid.id, 'Milieu 2');
      await a.sync({});
      await a.store.renameFolder(top.id, 'Haut 2');
      await a.sync({});
      assert.deepEqual(entities(account.id).map((e) => e.entityKind), ['annotation', 'annotation', 'game', 'folder', 'folder', 'folder']);
      await b.sync({ pageSize: 1 });
      await c.sync({ pageSize: 2 });
      const d = await w.install(account);
      await d.sync({ pageSize: 1 });
      await converged([...all, d]);
    });
  });

  it('keeps split publications pending until complete on all installations', async () => {
    await localWorld(async (w) => {
      const { account, a, b, c, all } = await trio(w);
      const line = (first: string, label: string) => {
        const board = new Chess();
        board.move(first);
        for (let i = 1; i < 54; i++) {
          const moves = board.moves();
          board.move(moves[(i * 13) % moves.length]);
          board.setComment(label + (i + 1));
        }
        return board.pgn();
      };
      const { id } = await a.import(line('d4', 'old-'));
      await settle(all);
      const head = space(account.id)!.head;
      await replaceLine(a, id, line('e4', 'new-'));
      const count = (await a.pending()).length;
      a.proxy.fault('push', { kind: 'drop-after' });
      await assert.rejects(a.sync({}), code('unavailable'));
      const fresh = await w.install(account);
      for (const d of [b, c, fresh]) {
        const r = await d.sync({ pageSize: 5 });
        assert.ok(r.dependencies > 0);
        assert.equal(r.conflicts, 0);
        await d.restart();
        assert.ok((await d.sync({})).dependencies > 0);
      }
      assert.equal((await b.store.getGame(id))!.moves[1]!.comment, 'old-2');
      assert.ok((await fresh.store.getGame(id))!.moves.every((m) => !m.comment));
      await a.restart();
      await a.sync({});
      await settle([b, c, fresh], { pageSize: 4 });
      await converged([...all, fresh]);
      assert.equal(space(account.id)!.head, head + count);
      assert.equal((await fresh.store.getGame(id))!.moves.at(-1)!.comment, 'new-54');
    });
  });

  it('survives interruptions and restarts of all three installations', async () => {
    await localWorld(async (w) => {
      const { a, b, c, all } = await trio(w);
      const ids = await importMany(a, 12, 0, 'x');
      a.proxy.fault('push', { kind: 'drop-after' });
      await assert.rejects(a.sync({}), code('unavailable'));
      await a.restart();
      await a.sync({});
      b.proxy.fault('pull', { kind: 'truncate' });
      c.proxy.fault('pull', { kind: 'drop-before' });
      await assert.rejects(b.sync({ pageSize: 3 }), code('unavailable'));
      await assert.rejects(c.sync({ pageSize: 3 }), code('unavailable'));
      for (const d of all) await d.restart();
      await settle(all, { pageSize: 3 });
      await b.store.renameGame(ids[0]!, 'B0');
      await c.store.deleteGame(ids[1]!);
      await a.store.updateGameMoveComment(ids[2]!, 1, 'A2');
      for (const d of all) {
        d.proxy.fault('push', { kind: 'drop-after' });
        await assert.rejects(d.sync({ pageSize: 2 }), code('unavailable'));
        await d.restart();
      }
      for (const d of all) await d.restart();
      await settle(all, { pageSize: 2 }, 3);
      await converged(all);
      for (const d of all) assertIdle(await d.sync({}));
    });
  });
});
