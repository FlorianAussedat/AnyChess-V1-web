import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createNodeGenerationBackupRuntime } from '../../nodeBackupRuntime.ts';
import { createSupabaseSqliteCloudBackupRemote } from '../../sqliteCloudBackupRemote.ts';
import { createSqliteCloudBackup, restoreSqliteCloudBackup, setSqliteCloudBackupContextForTests } from '../../sqliteCloudBackupSession.ts';
import { PLAIN_PGN, RICH_PGN } from '../lot05d1Fixture.ts';
import { groupEnabled } from './env.ts';
import { scenario } from './report.ts';
import { stagingWorld } from './world.ts';

describe('05D.2B remote restore', { skip: !groupEnabled('restore') }, () => {
  it('restores an earlier cloud copy and keeps the active library if restore is refused', async () => {
    await scenario('restore', 'previous-backup', true, async () => stagingWorld(async (w) => {
      const session = await w.session('A');
      const a1 = await w.install(session);
      await a1.import(PLAIN_PGN);
      await a1.sync({ initialPublication: 'grant' });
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
        await a1.db.close();
        const backup = await createSqliteCloudBackup();
        await a1.open();
        a1.connect();
        await a1.import(RICH_PGN);
        await a1.db.close();
        const before = (await a1.store.listGames()).length;
        await restoreSqliteCloudBackup(backup.meta.id);
        bind();
        await a1.open();
        a1.connect();
        assert.equal((await a1.store.listGames()).length, 1);
        await assert.rejects(restoreSqliteCloudBackup('00000000-0000-4000-8000-000000000000'));
        assert.equal((await a1.store.listGames()).length >= 1, true);
        assert.ok(before >= 1);
      } finally {
        setSqliteCloudBackupContextForTests(null);
      }
    }));
  });
});
