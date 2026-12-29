import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createNodeGenerationBackupRuntime } from '../../nodeBackupRuntime.ts';
import { createSupabaseSqliteCloudBackupRemote } from '../../sqliteCloudBackupRemote.ts';
import { createSqliteCloudBackup, listSqliteCloudBackups, setSqliteCloudBackupContextForTests } from '../../sqliteCloudBackupSession.ts';
import { RICH_PGN } from '../lot05d1Fixture.ts';
import { groupEnabled } from './env.ts';
import { scenario } from './report.ts';
import { stagingWorld } from './world.ts';

describe('05D.2B remote Storage', { skip: !groupEnabled('storage') }, () => {
  it('uploads, lists, downloads and deduplicates a synthetic backup', async () => {
    await scenario('storage', 'simple-backup', true, async () => stagingWorld(async (w) => {
      const session = await w.session('A');
      const a1 = await w.install(session);
      await a1.import(RICH_PGN);
      await a1.sync({ initialPublication: 'grant' });
      const root = join(w.dir, 'cloud-a');
      await mkdir(root, { recursive: true });
      const runtime = createNodeGenerationBackupRuntime();
      setSqliteCloudBackupContextForTests({
        runtime, root, activeDb: a1.path, appId: 'preview', userId: session.userId, owner: a1.owner,
        spaceId: a1.space, generation: '1',
        remote: createSupabaseSqliteCloudBackupRemote({ accessToken: () => null, ensureSession: () => session.auth.ensureAccessToken(), currentUserId: () => session.userId }),
        closeActive: async () => undefined,
        adoptRestoredSpace: async () => undefined,
        reopen: async () => undefined,
      });
      try {
        await a1.db.close();
        const first = await createSqliteCloudBackup();
        assert.equal(first.deduped, false);
        const listed = await listSqliteCloudBackups();
        assert.ok(listed.some((row) => row.id === first.meta.id));
        const again = await createSqliteCloudBackup();
        assert.equal(again.deduped, true);
        const missing = createSupabaseSqliteCloudBackupRemote({
          accessToken: () => null,
          ensureSession: () => session.auth.ensureAccessToken(),
          currentUserId: () => session.userId,
        });
        await assert.rejects(missing.download(`${session.userId}/preview/missing-object.db`));
      } finally {
        setSqliteCloudBackupContextForTests(null);
        await a1.open();
        a1.connect();
      }
    }));
  });
});
