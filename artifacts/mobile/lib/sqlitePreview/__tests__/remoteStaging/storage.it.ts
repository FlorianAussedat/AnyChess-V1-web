import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createNodeGenerationBackupRuntime } from '../../nodeBackupRuntime.ts';
import { createSupabaseSqliteCloudBackupRemote, type SqliteCloudBackupRemote } from '../../sqliteCloudBackupRemote.ts';
import {
  createSqliteCloudBackup, listSqliteCloudBackups, setSqliteCloudBackupContextForTests,
} from '../../sqliteCloudBackupSession.ts';
import { RICH_PGN } from '../lot05d1Fixture.ts';
import { sha256Bytes } from '../../backupDigest.ts';
import { groupEnabled } from './env.ts';
import { marker } from './registry.ts';
import { scenario } from './report.ts';
import { stagingWorld } from './world.ts';

function remoteOf(session: { auth: { ensureAccessToken: () => Promise<unknown> }; userId: string }): SqliteCloudBackupRemote {
  return createSupabaseSqliteCloudBackupRemote({
    accessToken: () => null,
    ensureSession: () => session.auth.ensureAccessToken() as Promise<{ status: 'ready'; token: string; userId: string } | { status: 'absent' | 'expired' | 'offline' | 'unavailable' }>,
    currentUserId: () => session.userId,
  });
}

describe('05D.2B remote Storage', { skip: !groupEnabled('storage') }, () => {
  it('uploads, lists, downloads, deduplicates and isolates accounts', async () => {
    await scenario('storage', 'simple-backup', true, async () => stagingWorld(async (w) => {
      const a = await w.session('A');
      const b = await w.session('B');
      const a1 = await w.install(a, { slot: 1 });
      await a1.import(RICH_PGN.replace('Tournoi de Lyon', marker('backup')));
      await a1.sync({ initialPublication: 'grant' });
      const root = join(w.dir, 'cloud-a');
      await mkdir(root, { recursive: true });
      const runtime = createNodeGenerationBackupRuntime();
      const real = remoteOf(a);
      let uploads = 0;
      const interrupted: SqliteCloudBackupRemote = {
        ...real,
        async upload(path, bytes) {
          uploads += 1;
          if (uploads === 1) throw new Error('simulated upload interruption');
          await real.upload(path, bytes);
        },
      };
      const bind = (remote: SqliteCloudBackupRemote) => setSqliteCloudBackupContextForTests({
        runtime, root, activeDb: a1.path, appId: 'preview', userId: a.userId, owner: a1.owner,
        spaceId: a1.space, generation: '1', remote,
        closeActive: async () => { await a1.db?.close().catch(() => undefined); },
        adoptRestoredSpace: async () => undefined,
        reopen: async () => { await a1.open(); a1.connect(); },
      });
      try {
        bind(interrupted);
        await assert.rejects(createSqliteCloudBackup(), { code: 'sqlite_cloud_backup_unavailable' });
        assert.equal(uploads, 1);
        const first = await createSqliteCloudBackup();
        assert.equal(first.deduped, false);
        assert.equal(first.meta.owner, a1.owner);
        assert.equal(first.meta.appId, 'preview');
        assert.ok(first.meta.storagePath.startsWith(`${a.userId}/preview/`));
        const listed = await listSqliteCloudBackups();
        assert.ok(listed.some((row) => row.id === first.meta.id));
        const downloaded = await real.download(first.meta.storagePath);
        assert.equal(downloaded.byteLength, first.meta.byteSize);
        assert.equal(await sha256Bytes(downloaded), first.meta.contentSha256);
        const again = await createSqliteCloudBackup();
        assert.equal(again.deduped, true);
        assert.equal(again.meta.id, first.meta.id);
        const listedAgain = await real.list(a.userId, 'preview');
        assert.equal(listedAgain.filter((row) => row.contentSha256 === first.meta.contentSha256).length, 1);
        await assert.rejects(real.download(`${a.userId}/preview/missing-object.db`));
        const listedB = await remoteOf(b).list(b.userId, 'preview');
        assert.equal(listedB.some((row) => row.id === first.meta.id), false);
        assert.equal((await remoteOf(b).list(a.userId, 'preview')).length, 0);
        await assert.rejects(remoteOf(b).download(first.meta.storagePath),
          (e: { httpStatus?: number; objectMissing?: boolean }) => e.httpStatus === 403 || e.httpStatus === 404 || e.objectMissing === true);
      } finally {
        setSqliteCloudBackupContextForTests(null);
        await a1.open();
        a1.connect();
      }
    }));
  });
});
