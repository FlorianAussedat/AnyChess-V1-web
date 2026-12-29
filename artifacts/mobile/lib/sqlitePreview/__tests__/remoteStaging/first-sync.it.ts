import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { libraryReaderGame, saveReaderComment } from '../../../gameLibrary/saveReaderGameToLibrary.ts';
import { mainLineNodeIds } from '../../../gameReader/readerEdits.ts';
import { armLocalSyncFoundation } from '../../sync/outbox.ts';
import { PLAIN_PGN, RICH_PGN } from '../lot05d1Fixture.ts';
import { groupEnabled } from './env.ts';
import { scenario } from './report.ts';
import { converged, settle, stagingWorld } from './world.ts';

describe('05D.2B first remote synchronization', { skip: !groupEnabled('first-sync') }, () => {
  it('publishes A1, recovers on A2, then converges an annotation change', async () => {
    await scenario('first-sync', 'a1-a2-reference', true, async () => stagingWorld(async (w) => {
      const session = await w.session('A');
      const a1 = await w.install(session, { armed: false });
      const folder = await a1.store.createFolder('Ouvertures');
      const other = await a1.store.createFolder('Analyses');
      const game = await a1.import(RICH_PGN, folder.id);
      await a1.import(PLAIN_PGN, other.id);
      await a1.store.updateGameMoveComment(game.id, 1, 'Avant publication');
      assert.equal((await a1.store.listGames()).length, 2);
      assert.ok((await a1.pending()).length >= 1);
      await armLocalSyncFoundation(a1.db);

      const asked = await a1.sync({});
      assert.equal(asked.consent, 'pending');
      assert.equal((await a1.sync({ initialPublication: 'defer' })).pushed, 0);
      const published = await a1.sync({ initialPublication: 'grant' });
      assert.ok(published.pushed > 0);
      assert.equal((await a1.pending()).length, 0);

      const a2 = await w.install(session);
      await a2.sync({ initialPublication: 'grant' });
      await settle([a1, a2]);
      await converged([a1, a2]);

      const tree = libraryReaderGame((await a2.store.getGame(game.id))!);
      await saveReaderComment({ gameId: game.id, game: tree, nodeId: mainLineNodeIds(tree)[1]!, comment: 'Depuis A2', store: a2.store });
      await a2.sync({});
      await a1.sync({});
      assert.equal((await a1.store.getGame(game.id))!.moves[0]!.comment, 'Depuis A2');
      await converged([a1, a2]);

      await a1.restart();
      await a2.restart();
      a1.connect();
      a2.connect();
      const idleA = await a1.sync({});
      const idleB = await a2.sync({});
      assert.equal(idleA.pushed + idleA.pulled, 0);
      assert.equal(idleB.pushed + idleB.pulled, 0);
      await converged([a1, a2]);
    }));
  });
});
