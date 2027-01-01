import assert from 'node:assert/strict';
import { it } from 'node:test';
import { copyFile } from 'node:fs/promises';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { captureSyncStateBeforeRestore, reconcileSyncStateAfterRestore } from '../sync/restore.ts';
import { readSyncInstallId, syncAckProof } from '../sync/outbox.ts';
import { reviewConflict, reviewOpenEntities } from '../sync/conflictReview.ts';
import { libraryReaderGame } from '../../gameLibrary/saveReaderGameToLibrary.ts';
import { serializeReaderGamePgn } from '../../analysis/exportEnrichedPgn.ts';
import { importPgnGames } from '../../gameLibrary/importPgnGames.ts';
import { world, RICH_PGN, PLAIN_PGN, replaceLine, type Device } from './lot05d1Fixture.ts';

async function cycle(...devices: Device[]) {
  for (const d of devices) await d.sync();
}

async function choose(
  d: Device,
  id: string,
  kind: 'folder' | 'game' | 'annotation' = 'game',
  choice: 'keep_both' | 'defer' | 'keep_remote' = 'keep_both',
) {
  const view = await reviewConflict(d.db, d.owner, { entity_kind: kind, entity_id: id });
  assert.ok(
    view.presentation.choices.some((c) => c.id === choice),
    view.presentation.notice ?? choice,
  );
  return d.client.resolve({
    entityId: id,
    entityKind: kind,
    choice,
    reviewToken: view.reviewToken,
    installId: (await readSyncInstallId(d.db))!,
    restoreEpoch: view.restoreEpoch,
    remoteRevision: view.current?.revision ?? null,
    examined: view.versions.map((v) => ({ versionId: v.version_id, digest: v.digest, revision: v.revision })),
  });
}

for (const mode of [
  'local',
  'keepRemote',
  'independentDelete',
  'missing',
  'editedLocal',
  'updated',
  'folder',
  'remote',
  'edited',
  'two',
  'only',
  'quota',
  'partial',
  'restore',
  'saved',
  'lost',
  'text',
  'deletedNote',
]) {
  it('05E composite ' + mode, async () =>
    world(async ({ device, dir, server }) => {
      const a = await device(),
        b = await device(),
        c = await device();
      const all = [a, b, c];
      await cycle(...all);
      const folder = mode === 'folder' ? await a.store.createFolder('Parent') : null;
      const sub = folder ? await a.store.createFolder('Child', folder.id) : null;
      const line = ['quota', 'partial', 'restore', 'saved'].includes(mode);
      const { id } = await a.import(line ? PLAIN_PGN : RICH_PGN, sub?.id);
      await cycle(...all);
      if (mode === 'updated') {
        await c.store.updateGameMoveComment(id, 1, 'Latest');
        await cycle(c, a, b);
      }
      const path = dir + '/prior.db';
      const save = async () => {
        await b.db.close();
        await copyFile(b.path, path);
        await b.open();
      };
      const restoring = ['restore', 'saved', 'lost', 'text'].includes(mode);
      if (restoring && mode !== 'saved') await save();
      if (line) {
        await replaceLine(a, id, '1. d4 d5 2. c4 e6 3. Nc3 ' + (mode === 'quota' ? '' : '{A3} ') + '*');
        await replaceLine(b, id, '1. d4 d5 2. c4 e6 3. Nf3 {B3} *');
      } else if (['remote', 'edited', 'two', 'only'].includes(mode)) {
        await a.store.deleteGame(id);
        if (mode !== 'only') await b.store.renameGame(id, 'B');
        if (mode !== 'remote') await b.store.updateGameMoveComment(id, 1, 'B1');
        if (mode === 'two') await b.store.updateGameMoveComment(id, 16, 'B16');
      } else {
        await a.store.renameGame(id, 'A');
        if (mode === 'independentDelete') await a.store.updateGameMoveComment(id, 1, '');
        if (mode === 'editedLocal') await a.store.updateGameMoveComment(id, 1, 'A1');
        if (folder) await b.store.deleteFolder(folder.id);
        else if (['lost', 'text', 'deletedNote'].includes(mode)) {
          await b.store.renameGame(id, 'B');
          if (mode !== 'lost') {
            await a.store.updateGameMoveComment(id, 1, mode === 'text' ? 'A1' : '');
            await b.store.updateGameMoveComment(id, 1, 'B1');
          }
        } else await b.store.deleteGame(id);
      }
      await cycle(a, b, a, b);
      for (const f of [folder, sub])
        if (f && (await b.client.inspect('folder', f.id)).open) await choose(b, f.id, 'folder');
      if (mode === 'missing') {
        await b.db.run('DELETE FROM sync_meta WHERE key LIKE ?', ['%' + id + ':local']);
        const view = await reviewConflict(b.db, b.owner, { entity_kind: 'game', entity_id: id });
        assert.deepEqual(
          view.presentation.choices.map((c) => c.id),
          ['defer'],
        );
        assert.match(view.presentation.notice ?? '', /invérifiables/);
        return;
      }
      if (mode === 'two') {
        const child = id + ':1';
        const view = await reviewConflict(b.db, b.owner, { entity_kind: 'annotation', entity_id: child });
        assert.deepEqual(
          view.presentation.choices.map((c) => c.id),
          ['defer'],
        );
        assert.match(view.presentation.notice ?? '', /partie/);
        await choose(b, child, 'annotation', 'defer');
      }
      let r = await choose(b, id, 'game', mode === 'keepRemote' ? 'keep_remote' : 'keep_both');
      if (mode === 'saved') await save();
      const transport = b.transport;
      if (mode === 'quota' || mode === 'partial') {
        if (mode === 'partial')
          await b.db.run(
            "UPDATE sync_meta SET value=json_remove(value,'$.publication[1]') WHERE key LIKE 'conflict_resolution:game%'",
          );
        const limit = server.quotaBytes;
        b.use({
          ...transport,
          push: async (q) => {
            server.quotaBytes = q.ops.some((o) => o.entityId.endsWith(':5')) ? 1 : limit;
            return transport.push(q);
          },
        });
        for (let i = 0; i < 8; i++) await cycle(b, a, c);
        assert.equal((await b.client.inspect('game', id)).resolution?.status, 'pending_publish');
        assert.ok((await b.pending()).some((o) => o.entity_id.endsWith(':5') && o.status === 'retry'));
        server.quotaBytes = limit;
        b.use(transport);
        if (mode === 'partial') {
          for (let i = 0; i < 8; i++) await cycle(b, a, c);
          assert.equal((await b.client.inspect('game', id)).resolution?.status, 'pending_publish');
          assert.equal(
            (await b.db.getFirst<{ n: number }>("SELECT count(*) n FROM sync_meta WHERE key LIKE 'resolution_op:%'"))
              ?.n,
            r.publishOpIds.length,
          );
          return;
        }
      }
      let lookups = 0;
      if (mode === 'lost' || mode === 'quota') {
        let lost = false;
        b.use({
          ...transport,
          push: async (q) => {
            await transport.push(q);
            lost = true;
            throw Error('lost');
          },
        });
        await b.sync().catch(() => undefined);
        assert.ok(lost);
        b.use({
          ...transport,
          lookup: async (q) => {
            lookups++;
            return transport.lookup(q);
          },
        });
      }
      if (restoring) {
        const state = await captureSyncStateBeforeRestore(b.db);
        await b.db.close();
        await copyFile(path, b.path);
        b.db = NodeOpeningsSqlDatabase.open(b.path);
        await reconcileSyncStateAfterRestore(b.db, state);
        await b.restart();
        await b.restart();
        const retained = async () =>
          (await b.db.getFirst<{ n: number }>("SELECT count(*) n FROM sync_meta WHERE key LIKE 'resolution_op:%'"))!.n;
        const before = await retained();
        await choose(b, id, 'game', 'defer');
        assert.ok(before > 0);
        assert.equal(await retained(), before);
        if (mode === 'lost') {
          const view = await reviewConflict(b.db, b.owner, { entity_kind: 'game', entity_id: id });
          assert.deepEqual(
            view.presentation.choices.map((c) => c.id),
            ['defer'],
          );
          assert.match(view.presentation.notice ?? '', /Reconnectez/);
        }
        if (mode === 'lost') {
          await cycle(b, b);
          assert.ok(lookups > 0);
        }
        r = await choose(b, id);
      }
      for (const d of all) {
        await d.restart();
        await d.restart();
      }
      for (let i = 0; i < 8; i++) await cycle(b, a, c);
      for (const d of all) {
        assert.deepEqual(await d.entities(), await b.entities());
        const projection = (device: Device) =>
          device.db.getAll(
            "SELECT entity_id, digest, deleted, remote_revision, base_revision FROM sync_entity_state WHERE entity_kind='game' ORDER BY entity_id",
          );
        assert.deepEqual(await projection(d), await projection(b));
        const tombstones = await d.db.getAll<{ entity_id: string }>(
          "SELECT entity_id FROM sync_tombstones WHERE entity_kind='game'",
        );
        if (mode !== 'keepRemote') assert.ok(!tombstones.some((row) => row.entity_id === r.copyIds[0]));
        if (
          [
            'local',
            'independentDelete',
            'editedLocal',
            'updated',
            'folder',
            'remote',
            'edited',
            'two',
            'only',
          ].includes(mode)
        ) {
          assert.ok(tombstones.some((row) => row.entity_id === id));
        }
        assert.equal((await d.pending()).length, 0);
        assert.equal((await d.client.dependencies()).length, 0);
        assert.equal((await reviewOpenEntities(d.db, d.owner)).length, 0);
        const copy = await d.store.getGame(mode === 'keepRemote' ? id : r.copyIds[0]!);
        assert.ok(copy);
        const pgn = serializeReaderGamePgn(libraryReaderGame(copy));
        const reimport = importPgnGames(pgn).imported;
        assert.equal(reimport.length, 1);
        assert.deepEqual(
          reimport[0]!.moves.map((m) => m.san),
          copy.moves.map((m) => m.san),
        );
        if (mode === 'local' || mode === 'remote') {
          assert.match(reimport[0]!.moves[0]!.comment ?? '', /Le centre/);
          assert.match(reimport[0]!.moves[15]!.comment ?? '', /Finale berlinoise/);
          assert.ok(reimport[0]!.hasVariations);
        }
        if (line) {
          assert.equal((await d.store.getGame(id))?.moves[4]?.comment, 'B3');
          assert.equal(copy.moves[4]?.san, 'Nc3');
          if (mode !== 'quota') assert.equal(copy.moves[4]?.comment, 'A3');
        } else {
          if (mode === 'independentDelete') assert.doesNotMatch(pgn, /Le centre/);
          else if (mode !== 'deletedNote')
            assert.match(
              pgn,
              mode === 'updated'
                ? /Latest/
                : mode === 'editedLocal' || mode === 'text'
                  ? /A1/
                  : ['edited', 'two', 'only'].includes(mode)
                    ? /B1/
                    : /Le centre/,
            );
          assert.match(pgn, mode === 'two' ? /B16/ : /Finale berlinoise/);
          if (mode === 'local' || mode === 'remote') {
            assert.match(pgn, /\[%clk 1:29:50\]/);
            assert.match(pgn, /\[%cal Ge1e8,Rd1d7\]/);
            assert.match(pgn, /\[%csl Yd5\]/);
          }
          if (folder) assert.notEqual(copy.folderId, sub?.id);
        }
      }
      const final = (await b.client.inspect('game', id)).resolution!;
      assert.equal(final.status, 'confirmed');
      for (const ref of final.publication!) {
        const op = (await b.ops()).find((o) => o.op_id === ref.id)!;
        assert.equal(op.digest, ref.digest);
        assert.equal(op.ack_proof, syncAckProof(op));
      }
      assert.equal(
        (await b.db.getFirst<{ n: number }>("SELECT count(*) n FROM sync_meta WHERE key LIKE 'resolution_op:%'"))?.n,
        0,
      );
    }),
  );
}
