import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Chess } from 'chess.js';
import { libraryReaderGame, saveReaderComment, saveReaderGameToLibrary, updateReaderGameInLibrary } from '../../../gameLibrary/saveReaderGameToLibrary.ts';
import { playMoveOnReader } from '../../../gameReader/explorationMoves.ts';
import { createGameReaderState, goToNode } from '../../../gameReader/gameReaderState.ts';
import { parseReaderPgn } from '../../../gameReader/parseReaderPgn.ts';
import { mainLineNodeIds } from '../../../gameReader/readerEdits.ts';
import { parsePgn } from '../../../repertoire/pgnParser.ts';
import { FEN_PGN, PLAIN_PGN, RICH_PGN } from '../lot05d1Fixture.ts';
import { groupEnabled } from './env.ts';
import { scenario } from './report.ts';
import { converged, settle, stagingWorld } from './world.ts';

const COMPLEX = `[Event "Coupe \\"A\\""]
[Site "Paris"]
[Date "2026.10.01"]
[White "Alice"]
[Black "Bob"]
[Result "0-1"]
[WhiteElo "1900"]
[ECO "B20"]
[Annotator "Moi"]
[Board "4"]

{ Introduction } 1. e4! { [%clk 0:09:58] [%eval 0.30] Début } c5? 2. Nf3 d6 3. d4 cxd4
(3... Nf6 $7 { [%cal Gf6e4] [%csl Re4] } 4. Nc3 (4. e5 dxe5) cxd4)
4. Nxd4 Nf6 { [%clk 0:08:00] } 0-1
`;

describe('05D.2B three-installation convergence', { skip: !groupEnabled('convergence') }, () => {
  it('converges folders, games, annotations and Unicode across A1 A2 A3', async () => {
    await scenario('convergence', 'three-installs', true, async () => stagingWorld(async (w) => {
      const session = await w.session('A');
      const all = [await w.install(session), await w.install(session), await w.install(session)];
      const [a, b, c] = all;
      for (const d of all) await d!.sync({ initialPublication: 'grant' });
      const root = await a!.store.createFolder('Racine');
      const child = await a!.store.createFolder('Enfant', root.id);
      await settle(all);
      await b!.store.renameFolder(child.id, 'Enfant renommé');
      await settle(all);
      const parsed = parseReaderPgn(PLAIN_PGN);
      assert.ok(parsed.ok);
      const saved = (await saveReaderGameToLibrary({ game: parsed.game, store: c!.store }))!;
      await settle(all);
      await a!.store.renameGame(saved.id, 'Créée par C');
      await settle(all);
      const tree = libraryReaderGame((await a!.store.getGame(saved.id))!);
      const grown = playMoveOnReader(goToNode(createGameReaderState(tree), mainLineNodeIds(tree).at(-1)!), 'b1', 'c3').game;
      await updateReaderGameInLibrary({ gameId: saved.id, game: grown, store: a!.store });
      await settle(all);
      await b!.store.updateGameMoveComment(saved.id, 1, 'un');
      await settle(all);
      await c!.store.updateGameMoveComment(saved.id, 1, '');
      await settle(all);
      await a!.store.updateGameMoveComment(saved.id, 1, 'deux');
      await settle(all);
      const ids = (await a!.store.importPgnText(`${COMPLEX}\n${RICH_PGN}\n${FEN_PGN}`, 'multi.pgn')).imported.map((g) => g.id);
      await settle(all);
      const onC = (await c!.store.getGame(ids[0]!))!;
      assert.equal(onC.moves[0]!.clock, '0:09:58');
      assert.equal(parsePgn(onC.source.rawPgn!)[0]!.headers.Board, '4');
      const variation = Object.values(libraryReaderGame(onC).nodesById).find((n) => n.san === 'dxe5');
      if (variation) {
        await saveReaderComment({
          gameId: ids[0]!, game: libraryReaderGame((await b!.store.getGame(ids[0]!))!),
          nodeId: variation.id, comment: 'Variante annotée', store: b!.store,
        });
        await settle(all);
      }
      const twin = await b!.import(PLAIN_PGN);
      assert.notEqual(twin.id, saved.id);
      await settle(all);
      for (let i = 0; i < 53; i++) await a!.store.createFolder(`Lot ${i}`);
      await settle(all, {}, 3);
      await a!.restart();
      a!.connect();
      await settle(all);
      await converged(all);
      assert.equal(new Chess().fen().startsWith('rnbqkbnr'), true);
    }));
  });
});
