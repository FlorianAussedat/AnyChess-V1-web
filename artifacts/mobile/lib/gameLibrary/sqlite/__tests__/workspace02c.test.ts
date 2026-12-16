import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lab, library } from './lab02c.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import {
  backupPublishedFixture,
  switchPublishedFixture,
  checkedLibrary,
} from '../publishedWorkspace.ts';
import { restorePublishedLibraryFixture, type Point } from '../migrationCoordinator.ts';
import { readControl, recordWorkspace } from '../../../openingsSqlite/workspaceControl.ts';
import { sourceKey } from '../migrationSource.ts';

type Space = Awaited<ReturnType<typeof lab>>;
const open = (d: Space) => GameLibraryStore.forPublishedFixture(d.db, d.owner, d.kv);
const backup = (d: Space) => backupPublishedFixture(d.db, d);
const originals = async (d: Space) =>
  Promise.all((await d.kv.getAllKeys()).map(async (k) => [k, await d.kv.getItem(k)]));
const restore = (d: Space, raw: string, safety: Awaited<ReturnType<typeof backup>>, stop?: Point) =>
  restorePublishedLibraryFixture(
    {
      db: d.db,
      owner: d.owner,
      kv: d.kv,
      reopen: d.reopen,
      point: async (stage) => {
        if (stage === stop) throw Error('interrupted');
      },
    },
    raw,
    safety,
  );

test('published archive retains exact extensions, ordering, annotations and sealed title after reopen', async () => {
  const d = await lab(1001, { shared: true });
  try {
    const original = await originals(d);
    await d.run();
    d.kv.unreadable = true;
    const first = await backup(d);
    const expected = JSON.parse(JSON.stringify(library(1001)));
    assert.deepEqual(JSON.parse(await checkedLibrary(first.fileText, d.owner)), expected);
    const store = await open(d);
    await store.renameGame('g0', 'Edited');
    await d.reopen();
    const second = await backup(d);
    const live = await (await open(d)).getGame('g0');
    Object.assign(expected.games[0], {
      displayName: 'Edited',
      revision: 2,
      updatedAt: live?.updatedAt,
    });
    assert.deepEqual(JSON.parse(second.envelope.docs[sourceKey]!), expected);
    await assert.rejects(restore(d, first.fileText, first), /modified_during_copy/);
    await d.db.run("UPDATE games SET display_name='bad' WHERE id='g0'");
    await assert.rejects(backup(d), /projection_mismatch/);
    d.kv.unreadable = false;
    assert.deepEqual(await originals(d), original);
    assert.equal(d.kv.writes, 0);
  } finally {
    await d.db.close();
  }
});

test('restore preserves later edits in old generation, survives interruption twice, idempotent after publication', async () => {
  const d = await lab(103, { owner: 'A', shared: true });
  try {
    const original = await originals(d);
    await d.run();
    const first = await backup(d);
    const store = await open(d);
    await store.renameGame('g0', 'Later edit');
    const safety = await backup(d);
    await assert.rejects(restore(d, '{}', safety), /backup_invalid/);
    await assert.rejects(restore(d, first.fileText, safety, 'after_commit'), /interrupted/);
    await assert.rejects(store.renameGame('g1', 'late'), /restore_pending/);
    await assert.rejects(d.run(), /restore_pending/);
    await assert.rejects(restore(d, safety.fileText, safety), /modified_during_copy/);
    await d.reopen();
    await assert.rejects(restore(d, first.fileText, safety, 'publishing'), /interrupted/);
    await d.reopen();
    await assert.rejects(backup(d), /restore_pending/);
    assert.equal((await restore(d, first.fileText, safety)).generation, '2');
    await d.reopen();
    assert.equal((await restore(d, first.fileText, safety)).generation, '2');
    assert.deepEqual((await backup(d)).envelope.docs, first.envelope.docs);
    assert.equal(
      (await d.db.getFirst("SELECT display_name FROM games WHERE generation=1 AND id='g0'"))
        ?.display_name,
      'Later edit',
    );
    assert.equal((await d.db.getFirst('SELECT COUNT(*) n FROM migration_operations'))?.n, 2);
    assert.deepEqual(await originals(d), original);
    assert.equal(d.kv.writes, 0);
  } finally {
    await d.db.close();
  }
});

test('A to guest to B to A on one file, rollback on wrong namespace, no implicit rebind', async () => {
  const a = await lab(4, { owner: 'A' });
  await a.run();
  const initial = await backup(a);
  await a.db.close();
  const guest = await lab(2, { owner: 'guest', path: a.path });
  await recordWorkspace(guest.db, await readControl(guest.db), 'guest', null);
  await guest.run();
  await guest.db.close();
  const b = await lab(7, { owner: 'B', path: a.path });
  await recordWorkspace(b.db, await readControl(b.db), 'B', null);
  await b.run();
  try {
    const stale = await open(b);
    const old = await backup(b);
    await assert.rejects(restore(b, initial.fileText, old), /owner_changed/);
    await assert.rejects(
      switchPublishedFixture(b.db, b, old.epoch, { owner: 'A', kv: guest.kv }),
      /owner_changed/,
    );
    assert.equal((await readControl(b.db))?.epoch, old.epoch);
    let epoch = await switchPublishedFixture(b.db, b, old.epoch, a);
    for (const [from, to, n] of [
      [a, guest, 2],
      [guest, b, 7],
      [b, a, 4],
    ] as const) {
      epoch = await switchPublishedFixture(b.db, from, epoch, to);
      await assert.rejects(stale.getGame('g0'), /owner_changed|stale_library/);
      const result = await backupPublishedFixture(b.db, to);
      assert.deepEqual(
        JSON.parse(result.envelope.docs[sourceKey]!),
        JSON.parse(JSON.stringify(library(n))),
      );
    }
    await b.reopen();
    assert.deepEqual((await backupPublishedFixture(b.db, a)).envelope.docs, initial.envelope.docs);
    await assert.rejects(switchPublishedFixture(b.db, a, initial.epoch, b), /stale_library/);
    assert.equal(a.kv.writes + guest.kv.writes + b.kv.writes, 0);
  } finally {
    await b.db.close();
  }
});

test('v2 envelope, historical v1 library, sibling preservation, damaged digest, concurrent edit and recovery', async () => {
  const d = await lab(4, { owner: 'guest' });
  try {
    await d.run();
    const { buildEnvelope, encodeBackupFile } = await import('../../../personalBackup/format.ts');
    const { buildScoreAttachment } = await import('../../../personalBackup/scoreAttachment.ts');
    const { buildBackupInventory } = await import('../../../personalBackup/inventory.ts');
    const { StorageKeys } = await import('../../../storage/StorageKeys.ts');
    const sibling = StorageKeys.userPreferences.key;
    await d.kv.inject(sibling, '{}');
    const safety = await backup(d);
    const game = library(1).games[0];
    const historical = {
      version: 1,
      games: [{ ...game, folderId: null }],
      future: { nullable: null },
    };
    const docs = {
      ...safety.envelope.docs,
      [sourceKey]: JSON.stringify(historical),
      [sibling]: null,
    };
    const envelope = await buildEnvelope({
      docs,
      inventory: buildBackupInventory(docs),
      accountScope: { ownerId: d.owner },
      compression: 'none',
      scoreJournal: await buildScoreAttachment(d.owner, []),
    });
    const raw = encodeBackupFile(envelope);
    const corrupt = encodeBackupFile({ ...envelope, docs: { ...docs, [sourceKey]: '{}' } });
    await assert.rejects(restore(d, corrupt, safety), /backup_invalid/);
    const store = await open(d);
    await assert.rejects(
      restorePublishedLibraryFixture(
        {
          db: d.db,
          owner: d.owner,
          kv: d.kv,
          reopen: d.reopen,
          point: async (stage) => {
            if (stage === 'before_prepare') await store.renameGame('g1', 'Newer');
          },
        },
        raw,
        safety,
      ),
      /modified_during_copy/,
    );
    const fresh = await backup(d);
    await restore(d, raw, fresh);
    const restored = await backup(d);
    assert.deepEqual(
      JSON.parse(restored.envelope.docs[sourceKey]!),
      JSON.parse(JSON.stringify(historical)),
    );
    assert.equal(restored.envelope.docs[sibling], '{}');
    await restore(d, fresh.fileText, restored);
    assert.deepEqual((await backup(d)).envelope.docs, fresh.envelope.docs);
    assert.equal(d.kv.writes, 0);
  } finally {
    await d.db.close();
  }
});

test('a new binding cannot adopt an earlier workspace merely because its owner matches', async () => {
  const d = await lab(1, { owner: 'A' });
  try {
    await d.run();
    await d.kv.inject(
      'anychess.cloud.workspaceGeneration.v1',
      JSON.stringify({ ownerId: 'A', generation: 7 }),
    );
    await assert.rejects(open(d), /stale_library/);
    await assert.rejects(backup(d), /stale_library/);
    assert.equal(d.kv.writes, 0);
  } finally {
    await d.db.close();
  }
});
