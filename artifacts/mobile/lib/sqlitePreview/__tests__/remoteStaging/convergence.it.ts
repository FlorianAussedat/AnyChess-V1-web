import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { libraryReaderGame, saveReaderGameToLibrary, updateReaderGameInLibrary } from '../../../gameLibrary/saveReaderGameToLibrary.ts';
import { playMoveOnReader } from '../../../gameReader/explorationMoves.ts';
import { createGameReaderState, goToNode } from '../../../gameReader/gameReaderState.ts';
import { parseReaderPgn } from '../../../gameReader/parseReaderPgn.ts';
import { mainLineNodeIds } from '../../../gameReader/readerEdits.ts';
import { parsePgn } from '../../../repertoire/pgnParser.ts';
import { syncPayloadDigest } from '../../sync/outbox.ts';
import { FEN_PGN, PLAIN_PGN, RICH_PGN } from '../lot05d1Fixture.ts';
import { groupEnabled } from './env.ts';
import { marker } from './registry.ts';
import { scenario } from './report.ts';
import { converged, settle, stagingWorld } from './world.ts';

const COMPLEX = `[Event "Coupe"]
[Site "Paris"]
[Date "2026.10.01"]
[White "Alice"]
[Black "Bob"]
[Result "0-1"]
[ECO "B20"]
[Annotator "Moi"]
[Board "4"]

1. e4 { [%clk 0:09:58] [%eval 0.30] Début } c5 2. Nf3 d6 3. d4 cxd4
(3... Nf6 $7 { [%cal Gf6e4] [%csl Re4] } 4. Nc3 (4. e5 dxe5) cxd4)
4. Nxd4 Nf6 { [%clk 0:08:00] } 0-1
`;

describe('05D.2B three-installation convergence', { skip: !groupEnabled('convergence') }, () => {
  it('keeps independent imports and ignores a later known reimport', async () => {
    await scenario('convergence', 'duplicate-cases', true, async () => stagingWorld(async (w) => {
      const session = await w.session('B');
      const all = [await w.install(session, { slot: 1 }), await w.install(session, { slot: 2 }), await w.install(session, { slot: 3 })];
      for (const d of all) await d.sync({ initialPublication: 'grant' });
      const pgn = PLAIN_PGN.replace('Rapide', marker('twin'));
      const left = await all[0]!.import(pgn);
      const right = await all[1]!.import(pgn);
      assert.notEqual(left.id, right.id);
      assert.equal(left.id === right.id, false);
      await settle(all, { initialPublication: 'grant' });
      for (const d of all) {
        assert.ok(await d.store.getGame(left.id));
        assert.ok(await d.store.getGame(right.id));
        const again = await d.store.importPgnText(pgn, 'again.pgn');
        assert.equal(again.imported.length, 0);
      }
    }));
  });

  it('converges folders, games, annotations and Unicode across three installations', async () => {
    await scenario('convergence', 'three-installs', true, async () => stagingWorld(async (w) => {
      const session = await w.session('B');
      const all = [await w.install(session, { slot: 1 }), await w.install(session, { slot: 2 }), await w.install(session, { slot: 3 })];
      const [a, b, c] = all;
      for (const d of all) await d!.sync({ initialPublication: 'grant' });
      const root = await a!.store.createFolder(marker('Racine'));
      const child = await a!.store.createFolder(marker('Enfant'), root.id);
      await settle(all);
      await b!.store.renameFolder(child.id, marker('Enfant-renomme'));
      await settle(all);
      const parsed = parseReaderPgn(PLAIN_PGN.replace('Rapide', marker('cree-par-C')));
      assert.ok(parsed.ok);
      const saved = (await saveReaderGameToLibrary({ game: parsed.game, store: c!.store }))!;
      await settle(all);
      const tree = libraryReaderGame((await a!.store.getGame(saved.id))!);
      const grown = playMoveOnReader(goToNode(createGameReaderState(tree), mainLineNodeIds(tree).at(-1)!), 'b1', 'c3').game;
      await updateReaderGameInLibrary({ gameId: saved.id, game: grown, store: a!.store });
      await settle(all);
      await b!.store.updateGameMoveComment(saved.id, 1, marker('un'));
      await settle(all);
      const stamped = `${COMPLEX.replace('Coupe', marker('Coupe'))}\n${RICH_PGN.replace('Tournoi de Lyon', marker('Riche'))}\n${FEN_PGN.replace('Étude', marker('Etude'))}`;
      const ids = (await a!.store.importPgnText(stamped, `${marker('multi')}.pgn`)).imported.map((g) => g.id);
      assert.equal(ids.length, 3);
      await settle(all);
      const onC = (await c!.store.getGame(ids[0]!))!;
      assert.equal(onC.moves[0]!.clock, '0:09:58');
      assert.equal(parsePgn(onC.source.rawPgn!)[0]!.headers.Board, '4');
      assert.ok(await c!.store.getGame(ids[1]!));
      assert.ok(await c!.store.getGame(ids[2]!));
      for (let i = 0; i < 53; i++) await a!.store.createFolder(marker(`Lot-${i}`));
      await settle(all, {}, 3);
      await a!.restart();
      a!.connect();
      await settle(all);
      await converged(all);
    }));
  });
});
