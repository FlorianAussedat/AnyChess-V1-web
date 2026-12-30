import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createSupabaseSqliteCloudBackupRemote } from '../../sqliteCloudBackupRemote.ts';
import { groupEnabled } from './env.ts';
import { campaignId, inventory, marker } from './registry.ts';
import { observedResponse, record, scenario } from './report.ts';
import { stagingWorld } from './world.ts';

describe('05D.2B controlled cleanup', { skip: !groupEnabled('cleanup') }, () => {
  it('inventories campaign residues without deleting remote data', async () => {
    await scenario('cleanup', 'read-only-inventory', true, async () => stagingWorld(async (w) => {
      const a = await w.session('A');
      const b = await w.session('B');
      const id = campaignId();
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
      observedResponse();
      // Never open a SQLite slot or start a sync cycle during inventory.
      const report = {
        campaignId: id,
        marker: marker('inventory'),
        local: inventory(),
        coverage: 'local registry and authenticated backup metadata only',
        backupsA: backupsA.map(row => ({ id: row.id, bytes: row.byteSize })),
        backupsB: backupsB.map(row => ({ id: row.id, bytes: row.byteSize })),
      };
      assert.ok(Array.isArray(backupsA) && Array.isArray(backupsB));
      record({ group: 'cleanup', name: 'inventory', status: 'not_run', remote: false, ms: 0, detail: JSON.stringify(report) });
    }));
  });
});
