import assert from 'node:assert/strict';
import { it } from 'node:test';
import { reviewContent, reviewEntities, reviewVersions } from '../sync/conflictReview.ts';
import { PLAIN_PGN, RICH_PGN, world } from './lot05d1Fixture.ts';

it('05E pages competing comments and deletion vs edit after restart without publishing', async () => {
  await world(async ({ device }) => {
    const a = await device();
    const b = await device();
    const game = await a.import(RICH_PGN);
    const other = await a.import(PLAIN_PGN);
    await a.sync();
    await b.sync();
    await a.store.updateGameMoveComment(game.id, 1, 'Texte A');
    await b.store.updateGameMoveComment(game.id, 1, 'Texte B');
    await a.store.deleteGame(other.id);
    await b.store.renameGame(other.id, 'Gardée');
    await a.sync();
    await b.sync();
    await b.restart();
    const before = await b.ops();
    const rows = await b.conflicts();
    const [note] = await reviewEntities(b.db, b.owner, undefined, 1);
    const [deleted] = await reviewEntities(b.db, b.owner, note, 1);
    assert.equal(note!.entity_id, game.id + ':1');
    assert.equal(deleted!.entity_id, other.id);
    assert.equal(deleted!.deletions, 1);
    assert.deepEqual(await reviewEntities(b.db, b.owner, deleted), []);
    for (const group of [note!, deleted!]) {
      const headers = await reviewVersions(b.db, b.owner, group);
      assert.equal(headers.length, group.versions);
      assert.ok(headers.length >= 2);
      assert.deepEqual(await reviewVersions(b.db, b.owner, group, headers[0]), headers.slice(1));
      const contents = [];
      for (const h of headers) {
        assert.ok(!('payload' in h));
        contents.push(await reviewContent(b.db, b.owner, h));
      }
      assert.match(contents.join(' '), group === note ? /Texte A/ : /Gardée/);
      if (group === note) assert.match(contents.join(' '), /Texte B/);
    }
    assert.deepEqual(await b.ops(), before);
    assert.deepEqual(await b.conflicts(), rows);
  });
});

it('05E rejects a wrong owner, unbounded page, wrong entity or damaged version', async () => {
  await world(async ({ device }) => {
    const a = await device();
    const b = await device();
    await assert.rejects(reviewEntities(b.db, 'wrong'), /owner_mismatch/);
    await assert.rejects(reviewEntities(b.db, b.owner, undefined, -1), /page_size/);
    const g = await a.import(PLAIN_PGN);
    await a.sync();
    await b.sync();
    await a.store.renameGame(g.id, 'A');
    await b.store.renameGame(g.id, 'B');
    await a.sync();
    await b.sync();
    const [group] = await reviewEntities(b.db, b.owner);
    const [h] = await reviewVersions(b.db, b.owner, group!);
    await assert.rejects(reviewContent(b.db, b.owner, { ...h!, entity_id: 'other' }), /review_changed/);
    await b.db.run("UPDATE sync_conflicts SET payload = 'damaged' WHERE version_id = ?", [h!.version_id]);
    await assert.rejects(reviewContent(b.db, b.owner, h!), /review_changed/);
  });
});
