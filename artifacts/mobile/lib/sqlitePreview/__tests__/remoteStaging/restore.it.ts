import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createNodeGenerationBackupRuntime } from '../../nodeBackupRuntime.ts';
import { createSupabaseSqliteCloudBackupRemote } from '../../sqliteCloudBackupRemote.ts';
import { createSqliteCloudBackup, restoreSqliteCloudBackup, setSqliteCloudBackupContextForTests } from '../../sqliteCloudBackupSession.ts';
import { PLAIN_PGN, RICH_PGN } from '../lot05d1Fixture.ts';
import { readSyncInstallId } from '../../sync/outbox.ts';
import { groupEnabled } from './env.ts';
import { marker } from './registry.ts';
import { scenario } from './report.ts';
import { stagingWorld } from './world.ts';

describe('05D.2B remote restore', { skip: !groupEnabled('restore') }, () => {
  it('restores an earlier cloud copy and keeps the active library if restore is refused', async () => {
    await scenario('restore', 'previous-backup', true, async () => stagingWorld(async (w) => {
      const session = await w.session('B');
      const a1 = await w.install(session, { slot: 2 });
      const kept = await a1.import(PLAIN_PGN.replace('Rapide', marker('restore-keep')));
      await a1.sync({ initialPublication: 'grant' });
      const before = await a1.entities();
      const install = await readSyncInstallId(a1.db);
      const root = join(w.dir, 'cloud-restore');
      await mkdir(root, { recursive: true });
      const runtime = createNodeGenerationBackupRuntime();
      const bind = () => setSqliteCloudBackupContextForTests({
        runtime, root, activeDb: a1.path, appId: 'preview', userId: session.userId, owner: a1.owner,
        spaceId: a1.space, generation: '1',
        remote: createSupabaseSqliteCloudBackupRemote({
          accessToken: () => null,
          ensureSession: () => session.auth.ensureAccessToken(),
          currentUserId: () => session.userId,
        }),
        closeActive: async () => { await a1.db.close().catch(() => undefined); },
        adoptRestoredSpace: async () => undefined,
        reopen: async () => { await a1.open(); a1.connect(); },
      });
      try {
        bind();
        const backup = await createSqliteCloudBackup();
        await a1.open();
        a1.connect();
        const extra = await a1.import(RICH_PGN);
        const changed = await a1.entities();
        assert.notDeepEqual(changed, before);
        await restoreSqliteCloudBackup(backup.meta.id);
        await a1.open();
        a1.connect();
        assert.deepEqual(await a1.entities(), before);
        assert.equal(await readSyncInstallId(a1.db), install);
        assert.ok(await a1.store.getGame(kept.id));
        assert.equal(await a1.store.getGame(extra.id), null);
        const snapshot = await a1.entities();
        await assert.rejects(restoreSqliteCloudBackup('00000000-0000-4000-8000-000000000000'));
        await a1.open();
        a1.connect();
        assert.deepEqual(await a1.entities(), snapshot);
        await a1.restart();
        a1.connect();
        const idle = await a1.sync({});
        assert.equal(idle.pushed, 0);
      } finally {
        setSqliteCloudBackupContextForTests(null);
      }
    }));
  });
});
