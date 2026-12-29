/** Configuration guard. This file alone is not a remote qualification. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { REMOTE_SYNC_ENABLED } from '../../sync/remote/contract.ts';
import { STAGING_SYNC_ORIGIN, STAGING_SYNC_PROJECT_REF, createSupabaseSyncTransport } from '../../sync/remote/supabaseTransport.ts';
import { missingRemoteEnv } from './env.ts';
import { record } from './report.ts';

describe('05D.2B remote staging guard', () => {
  it('keeps product sync closed and refuses a remote run without the staging lock', () => {
    assert.equal(REMOTE_SYNC_ENABLED, false);
    const missing = missingRemoteEnv();
    if (process.env.ANYCHESS_REMOTE_SYNC_STAGING !== '1') {
      record({ group: 'guard', name: 'lock', status: 'blocked', remote: false, ms: 0, detail: missing.join(',') });
      return;
    }
    if (missing.length) {
      record({ group: 'guard', name: 'lock', status: 'blocked', remote: false, ms: 0, detail: missing.join(',') });
      throw Object.assign(new Error(`blocked: ${missing.join(',')}`), { blocked: true });
    }
    assert.equal(process.env.ANYCHESS_STAGING_PROJECT_REF, STAGING_SYNC_PROJECT_REF);
    assert.equal(process.env.ANYCHESS_STAGING_SUPABASE_URL, STAGING_SYNC_ORIGIN);
    assert.throws(() => createSupabaseSyncTransport({
      url: 'https://zqfxnzwtptepulmgpxhb.supabase.co', apiKey: 'sb_publishable_x', harness: true,
      staging: { kind: 'staging-qualification', projectRef: STAGING_SYNC_PROJECT_REF },
      auth: { ensureAccessToken: async () => ({ status: 'absent' }), refreshSession: async () => false, getUser: async () => null },
      userId: '01234567-89ab-4def-8123-456789abcdef', appId: 'preview',
    }), /remote_sync_endpoint/);
    record({ group: 'guard', name: 'lock', status: 'not_run', remote: false, ms: 0, detail: 'guard only' });
  });
});
