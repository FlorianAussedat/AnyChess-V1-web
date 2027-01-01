import assert from 'node:assert/strict';
import { it } from 'node:test';
import { readSyncInstallId } from '../sync/outbox.ts';
import { reviewConflict } from '../sync/conflictReview.ts';
import { world, RICH_PGN, PLAIN_PGN } from './lot05d1Fixture.ts';

for (const independent of [false, true]) {
  it(`05E split deletion requires review before copying annotations (independent=${independent})`, async () => {
    await world(async ({ device }) => {
      const a = await device(), b = await device();
      const sync = async () => { await a.sync(); await b.sync(); };
      await sync();
      const { id } = await a.import(RICH_PGN);
      await sync();
      if (independent) {
        await a.store.updateGameMoveComment(id, 1, '');
        await sync();
      }
      await a.store.deleteGame(id);
      const raw = a.transport;
      a.use({ ...raw, push: async q => {
        if (q.ops.some(op => op.entityId === id)) throw Error('stop-parent');
        return raw.push(q);
      } });
      await assert.rejects(a.sync(), /stop-parent/);
      a.use(raw);
      await b.sync();
      await b.restart();
      await b.store.renameGame(id, 'Renommée');
      await sync();
      const review = () => reviewConflict(b.db, b.owner, { entity_kind: 'game', entity_id: id });
      const decide = async (choice: 'defer' | 'keep_both', recoverCommentPlies?: number[]) => {
        const v = await review();
        return b.client.resolve({
          entityId: id, entityKind: 'game', choice, recoverCommentPlies,
          reviewToken: v.reviewToken, installId: (await readSyncInstallId(b.db))!,
          restoreEpoch: v.restoreEpoch, remoteRevision: v.current?.revision ?? null,
          examined: v.versions.map(h => ({ versionId: h.version_id, digest: h.digest, revision: h.revision })),
        });
      };
      await assert.rejects(decide('keep_both'), /conflict_review_children/);
      assert.match((await review()).presentation.notice ?? '', /commentaires/i);
      await decide('defer');
      const other = await b.import(PLAIN_PGN);
      await b.restart();
      await sync(); await sync();
      assert.ok(await a.store.getGame(other.id));
      const v = await review();
      assert.ok(v.open);
      assert.equal(v.resolution?.status, 'deferred');
      assert.match(v.recoverableComments.find(n => n.ply === 1)!.comment, /Le centre/);
      assert.match(v.recoverableComments.find(n => n.ply === 16)!.comment, /Finale berlinoise/);
      await assert.rejects(decide('keep_both', [99]), /conflict_review_children/);
      const result = await decide('keep_both', independent ? [16] : [1, 16]);
      for (let i = 0; i < 2; i++) { await a.restart(); await b.restart(); }
      for (let i = 0; i < 8; i++) await sync();
      for (const d of [a, b]) {
        const copy = (await d.store.getGame(result.copyIds[0]!))!;
        if (independent) assert.equal(copy.moves[0]!.comment, undefined);
        else assert.match(copy.moves[0]!.comment!, /%clk.*Le centre/);
        assert.match(copy.moves[15]!.comment!, /%cal.*Finale berlinoise/);
        assert.equal((await d.pending()).length, 0);
      }
      assert.equal((await review()).resolution?.status, 'confirmed');
    });
  });
}
