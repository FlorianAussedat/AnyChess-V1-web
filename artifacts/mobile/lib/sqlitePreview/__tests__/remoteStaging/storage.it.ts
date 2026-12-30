import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createNodeGenerationBackupRuntime } from '../../nodeBackupRuntime.ts';
import { createSupabaseSqliteCloudBackupRemote } from '../../sqliteCloudBackupRemote.ts';
import {
  createSqliteCloudBackup, listSqliteCloudBackups, setSqliteCloudBackupContextForTests,
} from '../../sqliteCloudBackupSession.ts';
import { RICH_PGN } from '../lot05d1Fixture.ts';
import { groupEnabled } from './env.ts';
import { marker } from './registry.ts';
import { scenario } from './report.ts';
import { stagingWorld } from './world.ts';

function remoteOf(session: { auth: { ensureAccessToken: () => Promise<unknown> }; userId: string }) {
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
      setSqliteCloudBackupContextForTests({
        runtime, root, activeDb: a1.path, appId: 'preview', userId: a.userId, owner: a1.owner,
        spaceId: a1.space, generation: '1', remote: remoteOf(a),
        closeActive: async () => undefined, adoptRestoredSpace: async () => undefined, reopen: async () => undefined,
      });
      try {
        await a1.db.close();
        const first = await createSqliteCloudBackup();
        assert.equal(first.deduped, false);
        assert.equal(first.meta.owner, a1.owner);
        const listed = await listSqliteCloudBackups();
        assert.ok(listed.some((row) => row.id === first.meta.id));
        const downloaded = await remoteOf(a).download(first.meta.storagePath);
        assert.equal(downloaded.byteLength, first.meta.byteSize);
        const again = await createSqliteCloudBackup();
        assert.equal(again.deduped, true);
        await assert.rejects(remoteOf(a).download(`${a.userId}/preview/missing-object.db`));
        const listedB = await remoteOf(b).list(b.userId, 'preview');
        assert.equal(listedB.some((row) => row.id === first.meta.id), false);
        await assert.rejects(remoteOf(b).download(first.meta.storagePath));
      } finally {
        setSqliteCloudBackupContextForTests(null);
        await a1.open();
        a1.connect();
      }
    }));
  });
});
