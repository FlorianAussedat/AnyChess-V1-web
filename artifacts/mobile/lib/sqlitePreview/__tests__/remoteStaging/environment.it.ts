import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { groupEnabled, stagingConfig } from './env.ts';
import { observedResponse, record, scenario } from './report.ts';
import { remoteRpc } from './world.ts';

describe('05D.2B remote environment', { skip: !groupEnabled('environment') }, () => {
  it('reaches only the staging origin and refuses anonymous RPC', async () => {
    if (!groupEnabled('environment')) {
      record({ group: 'environment', name: 'origin', status: 'not_run', remote: false, ms: 0 });
      return;
    }
    await scenario('environment', 'origin-and-anon-rpc', true, async () => {
      const { url, key } = stagingConfig();
      const health = await fetch(`${url}/auth/v1/health`, { headers: { apikey: key } });
      assert.equal(health.ok, true, `health ${health.status}`);
      const anon = await remoteRpc('/rest/v1/rpc/anychess_sync_v1_open', {
        key,
        body: { p_request: { protocol: 2, expectedUserId: '01234567-89ab-4def-8123-456789abcdef', appId: 'preview', installId: 'anon', restoreEpoch: 0, cursor: null, settledSeq: 0 } },
      });
      assert.ok(anon.status === 401 || anon.status === 403, `anon rpc ${anon.status}`);
      observedResponse();
    });
  });
});
