import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { groupEnabled } from './env.ts';
import { scenario } from './report.ts';
import { stagingWorld } from './world.ts';

describe('05D.2B remote RPC transport', { skip: !groupEnabled('transport') }, () => {
  it('opens a Preview space with an authenticated staging session', async () => {
    await scenario('transport', 'open-preview', true, async () => stagingWorld(async (w) => {
      const session = await w.session('A');
      const install = await w.install(session, { slot: 1 });
      const report = await install.sync({ initialPublication: 'grant' });
      assert.equal(report.verification, 'complete');
      const { readSyncInstallId } = await import('../../sync/outbox.ts');
      const installId = await readSyncInstallId(install.db);
      assert.ok(installId);
      const opened = await session.transport('preview').open({
        protocol: 2, expectedUserId: session.userId, appId: 'preview', installId: installId!,
        restoreEpoch: 0, cursor: null, settledSeq: 0,
      });
      assert.ok(opened.generation >= 1);
    }));
  });
});
