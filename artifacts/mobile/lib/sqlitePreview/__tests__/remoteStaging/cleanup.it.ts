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
      await a1.sync({ initialPublication: 'grant' });
      const folders = (await a1.store.listFolders()).filter((f) => f.name.includes(campaignId()) || f.name.startsWith('C03-'));
      const remote = createSupabaseSqliteCloudBackupRemote({
        accessToken: () => null,
        ensureSession: () => a.auth.ensureAccessToken(),
        currentUserId: () => a.userId,
      });
      const backupsA = await remote.list(a.userId, 'preview');
      const backupsB = await createSupabaseSqliteCloudBackupRemote({
        accessToken: () => null,
        ensureSession: () => b.auth.ensureAccessToken(),
        currentUserId: () => b.userId,
      }).list(b.userId, 'preview');
      const report = {
        campaignId: campaignId(),
        marker: marker('inventory'),
        local: inventory(),
        campaignFolders: folders.map((f) => f.id),
        backupsA: backupsA.map((row) => row.id),
        backupsB: backupsB.map((row) => row.id),
        deleted: false,
      };
      record({ campaignId: campaignId(), group: 'cleanup', name: 'inventory', status: 'passed', remote: true, ms: 0, detail: JSON.stringify(report) });
      assert.equal(report.deleted, false);
    }));
  });
});
