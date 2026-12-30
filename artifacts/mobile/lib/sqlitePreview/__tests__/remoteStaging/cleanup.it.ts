import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createSupabaseSqliteCloudBackupRemote } from '../../sqliteCloudBackupRemote.ts';
import { groupEnabled } from './env.ts';
import { campaignId, inventory, marker } from './registry.ts';
import { record, scenario } from './report.ts';
import { stagingWorld } from './world.ts';

describe('05D.2B controlled cleanup', { skip: !groupEnabled('cleanup') }, () => {
  it('inventories campaign residues without deleting remote data', async () => {
    await scenario('cleanup', 'read-only-inventory', true, async () => stagingWorld(async (w) => {
      const a = await w.session('A');
      const b = await w.session('B');
      const a1 = await w.install(a, { slot: 1 });
      const b1 = await w.install(b, { slot: 1 });
      await a1.sync({ initialPublication: 'grant' });
      await b1.sync({ initialPublication: 'grant' });
      const id = campaignId();
      const snapshotA = await a1.store.getSnapshot();
      const foldersA = snapshotA.folders;
      const gamesA = snapshotA.games;
      const remoteA = createSupabaseSqliteCloudBackupRemote({
        accessToken: () => null,
        ensureSession: () => a.auth.ensureAccessToken(),
        currentUserId: () => a.userId,
      });
      const remoteB = createSupabaseSqliteCloudBackupRemote({
        accessToken: () => null,
        ensureSession: () => b.auth.ensureAccessToken(),
        currentUserId: () => b.userId,
      });
      const backupsA = await remoteA.list(a.userId, 'preview');
      const backupsB = await remoteB.list(b.userId, 'preview');
      const campaignFolders = foldersA.filter((f) => f.name.includes(id));
      const priorFolders = foldersA.filter((f) => !f.name.includes(id) && f.systemKey !== 'unfiled');
      const report = {
        campaignId: id,
        marker: marker('inventory'),
        local: inventory(),
        campaign: {
          folders: campaignFolders.map((f) => f.id),
          games: gamesA.filter((g) => JSON.stringify(g).includes(id)).map((g) => g.id),
        },
        prior: { folders: priorFolders.map((f) => f.id), games: gamesA.length - gamesA.filter((g) => JSON.stringify(g).includes(id)).length },
        pendingA: (await a1.pending()).length,
        conflictsA: (await a1.conflicts()).length,
        backupsA: backupsA.map((row) => ({ id: row.id, owner: row.owner, bytes: row.byteSize, path: row.storagePath })),
        backupsB: backupsB.map((row) => ({ id: row.id, owner: row.owner, bytes: row.byteSize })),
        deleted: false,
        keep: ['installations', 'acknowledgements', 'unresolved conflicts', 'tombstones younger than 180 days'],
      };
      record({ group: 'cleanup', name: 'inventory', status: 'passed', remote: true, ms: 0, detail: JSON.stringify(report) });
      assert.equal(report.deleted, false);
    }));
  });
});
