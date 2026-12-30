import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { libraryReaderGame, saveReaderComment } from '../../../gameLibrary/saveReaderGameToLibrary.ts';
import { mainLineNodeIds } from '../../../gameReader/readerEdits.ts';
import { armLocalSyncFoundation, isLocalSyncArmed } from '../../sync/outbox.ts';
import { PLAIN_PGN, RICH_PGN } from '../lot05d1Fixture.ts';
import { groupEnabled } from './env.ts';
import { marker } from './registry.ts';
import { record, scenario } from './report.ts';
import { converged, settle, stagingWorld } from './world.ts';

describe('05D.2B first remote synchronization', { skip: !groupEnabled('first-sync') }, () => {
  it('publishes A1, recovers on A2, then converges an annotation change', async () => {
    await scenario('first-sync', 'a1-a2-reference', true, async () => stagingWorld(async (w) => {
      const session = await w.session('A');
      const a1 = await w.install(session, { armed: false, slot: 1 });
      const virgin = a1.mode === 'virgin-local' || !(await isLocalSyncArmed(a1.db));
      record({
        group: 'first-sync', name: 'mode', status: 'not_run', remote: false, ms: 0,
        detail: virgin ? 'virgin-local-on-existing-or-empty-server' : 'resume-existing-install',
      });

      if (virgin) {
        const folder = await a1.store.createFolder(marker('Ouvertures'));
        const other = await a1.store.createFolder(marker('Analyses'));
        const game = await a1.import(RICH_PGN.replace('Tournoi de Lyon', marker('riche')), folder.id);
        await a1.import(PLAIN_PGN.replace('Rapide', marker('simple')), other.id);
        await a1.store.updateGameMoveComment(game.id, 1, marker('premier'));
        assert.equal((await a1.pending()).length, 0);
        assert.ok(await a1.store.getGame(game.id));
        await armLocalSyncFoundation(a1.db);
        assert.equal((await a1.pending()).length, 0);

        const asked = await a1.sync({});
        assert.equal(asked.pushed, 0);
        assert.equal(asked.consent, 'pending');
        assert.equal((await a1.sync({ initialPublication: 'defer' })).pushed, 0);
        assert.ok(await a1.store.getGame(game.id));
        const published = await a1.sync({ initialPublication: 'grant' });
        assert.ok(published.pushed > 0);
        assert.equal((await a1.pending()).length, 0);

        const a2 = await w.install(session, { slot: 3 });
        await a2.sync({ initialPublication: 'grant' });
        await settle([a1, a2]);
        assert.ok(await a2.store.getGame(game.id));
        await converged([a1, a2]);

        const tree = libraryReaderGame((await a2.store.getGame(game.id))!);
        const nodes = mainLineNodeIds(tree);
        await saveReaderComment({ gameId: game.id, game: tree, nodeId: nodes[1]!, comment: marker('second'), store: a2.store });
        await a2.sync({});
        await a1.sync({});
        const after = (await a1.store.getGame(game.id))!;
        assert.equal(after.moves[0]!.comment, marker('premier'));
        assert.equal(after.moves[1]!.comment, marker('second'));
        await converged([a1, a2]);

        await a1.restart();
        await a2.restart();
        a1.connect();
        a2.connect();
        assert.equal((await a1.sync({})).pushed, 0);
        assert.equal((await a2.sync({})).pushed, 0);
        await converged([a1, a2]);
        return;
      }

      await a1.sync({ initialPublication: 'grant' });
      assert.equal((await a1.pending()).length, 0);
      const folder = await a1.store.createFolder(marker('Reprise'));
      const game = await a1.import(RICH_PGN.replace('Tournoi de Lyon', marker('reprise')), folder.id);
      await a1.store.updateGameMoveComment(game.id, 1, marker('premier'));
      assert.ok((await a1.pending()).length >= 1);
      assert.ok((await a1.sync({})).pushed > 0);
      const a2 = await w.install(session, { slot: 3 });
      await a2.sync({ initialPublication: 'grant' });
      await settle([a1, a2]);
      assert.ok(await a2.store.getGame(game.id));
      const tree = libraryReaderGame((await a2.store.getGame(game.id))!);
      await saveReaderComment({ gameId: game.id, game: tree, nodeId: mainLineNodeIds(tree)[1]!, comment: marker('second'), store: a2.store });
      await settle([a1, a2]);
      const after = (await a1.store.getGame(game.id))!;
      assert.equal(after.moves[0]!.comment, marker('premier'));
      assert.equal(after.moves[1]!.comment, marker('second'));
      await a1.restart();
      await a2.restart();
      a1.connect();
      a2.connect();
      assert.equal((await a1.sync({})).pushed, 0);
      assert.equal((await a2.sync({})).pushed, 0);
      await converged([a1, a2]);
    }));
  });
});
