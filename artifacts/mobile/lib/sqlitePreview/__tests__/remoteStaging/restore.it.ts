import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createNodeGenerationBackupRuntime } from '../../nodeBackupRuntime.ts';
import { createSupabaseSqliteCloudBackupRemote } from '../../sqliteCloudBackupRemote.ts';
import { createSqliteCloudBackup, restoreSqliteCloudBackup, setSqliteCloudBackupContextForTests } from '../../sqliteCloudBackupSession.ts';
import { PLAIN_PGN, RICH_PGN } from '../lot05d1Fixture.ts';
import { readSyncMeta } from '../../sync/migrate.ts';
import { readSyncInstallId } from '../../sync/outbox.ts';
import { SYNC_META_RESTORE_EPOCH } from '../../sync/schema.ts';
import { groupEnabled } from './env.ts';
import { marker } from './registry.ts';
import { scenario } from './report.ts';
import { stagingWorld } from './world.ts';

describe('05D.2B remote restore', { skip: !groupEnabled('restore') }, () => {
  it('restores an earlier cloud copy and keeps the active library if restore is refused', async () => {
    await scenario('restore', 'previous-backup', true, async () => stagingWorld(async (w) => {
      const session = await w.session('B');
      const device = await w.install(session, { slot: 2 });
      const kept = await device.import(PLAIN_PGN.replace('Rapide', marker('restore-keep')));
      await device.sync({ initialPublication: 'grant' });
      const before = await device.entities();
      const beforeContent = await device.content();
      const install = await readSyncInstallId(device.db);
      const epoch = await readSyncMeta(device.db, SYNC_META_RESTORE_EPOCH);
      const prior = await device.pending();
      assert.ok(prior.every(op => op.status === "conflict"));
      const cursor = await device.db.getFirst<{ pull_cursor: string | null }>('SELECT pull_cursor FROM sync_checkpoint LIMIT 1');
      const root = join(w.dir, 'cloud-restore');
      await mkdir(root, { recursive: true });
      const runtime = createNodeGenerationBackupRuntime();
      const bind = () => setSqliteCloudBackupContextForTests({
        runtime, root, activeDb: device.path, appId: 'preview', userId: session.userId, owner: device.owner,
        spaceId: device.space, generation: '1',
        remote: createSupabaseSqliteCloudBackupRemote({
          accessToken: () => null,
          ensureSession: () => session.auth.ensureAccessToken(),
          currentUserId: () => session.userId,
        }),
        closeActive: async () => { await device.db?.close().catch(() => undefined); },
        adoptRestoredSpace: async () => undefined,
        reopen: async () => { await device.open(); device.connect(); },
      });
      try {
        bind();
        const backup = await createSqliteCloudBackup();
        if (!device.db) await device.open();
        device.connect();
        const extra = await device.import(RICH_PGN.replace('Tournoi de Lyon', marker('restore-extra')));
        assert.notDeepEqual(await device.entities(), before);
        const outstanding = await device.pending();
        const added = outstanding.filter(op => !prior.some(old => old.op_id === op.op_id));
        assert.equal(added.length, 3);
        assert.ok(added.every(op => op.status === 'pending'));
        await restoreSqliteCloudBackup(backup.meta.id);
        assert.deepEqual(await device.entities(), before);
        assert.deepEqual((await device.content()).games.map((g) => g.id).sort(), beforeContent.games.map((g) => g.id).sort());
        assert.equal(await readSyncInstallId(device.db), install);
        assert.equal(await device.store.getGame(extra.id), null);
        assert.ok(await device.store.getGame(kept.id));
        const restoredEpoch = Number((await readSyncMeta(device.db, SYNC_META_RESTORE_EPOCH)) ?? '0');
        assert.ok(restoredEpoch > Number(epoch ?? '0'));
        const restoredCursor = await device.db.getFirst<{ pull_cursor: string | null; invalidated: number }>('SELECT invalidated, pull_cursor FROM sync_checkpoint LIMIT 1');
        assert.ok(restoredCursor);
        assert.ok(cursor);
        assert.equal(restoredCursor.invalidated, 1);
        assert.equal(restoredCursor.pull_cursor, '0');
        const snapshot = await device.entities();
        const pendingBefore = await device.pending();
        await assert.rejects(restoreSqliteCloudBackup('00000000-0000-4000-8000-000000000000'));
        assert.deepEqual(await device.entities(), snapshot);
        assert.deepEqual(await device.pending(), pendingBefore);
        await device.restart();
        device.connect();
        const idle = await device.sync({});
        assert.equal(idle.pushed, 0);
        const retained = await device.pending();
        const conflicts = await device.conflicts();
        assert.equal(retained.length, outstanding.length);
        for (const op of outstanding) {
          const copy = retained.find(r => r.op_id === op.op_id);
          assert.equal(copy?.status, 'conflict');
          assert.equal(copy?.digest, op.digest);
          assert.ok(conflicts.some(v => v.op_id === op.op_id && v.digest === op.digest && v.payload === op.payload));
        }
      } finally {
        setSqliteCloudBackupContextForTests(null);
      }
    }));
  });
});
