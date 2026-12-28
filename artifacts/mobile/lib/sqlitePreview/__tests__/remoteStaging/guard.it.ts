/** Opt-in remote staging suite. Ordinary test commands never load this file. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { REMOTE_SYNC_ENABLED } from '../../sync/remote/contract.ts';
import { STAGING_SYNC_ORIGIN, STAGING_SYNC_PROJECT_REF } from '../../sync/remote/supabaseTransport.ts';

const unlocked = process.env.ANYCHESS_REMOTE_SYNC_STAGING === '1';
const url = process.env.ANYCHESS_STAGING_SUPABASE_URL ?? '';
const ref = process.env.ANYCHESS_STAGING_PROJECT_REF ?? '';

describe('05D.2B remote staging guard', () => {
  it('refuses to run unless the isolated staging project is named explicitly', () => {
    assert.equal(REMOTE_SYNC_ENABLED, false);
    if (!unlocked) {
      assert.equal(unlocked, false);
      return;
    }
    assert.equal(ref, STAGING_SYNC_PROJECT_REF);
    assert.equal(url, STAGING_SYNC_ORIGIN);
    assert.notEqual(ref, 'zqfxnzwtptepulmgpxhb');
    assert.notEqual(ref, 'ennjmfxmjqkxqmjazqqy');
    assert.ok(process.env.ANYCHESS_STAGING_ANON_KEY, 'publishable staging key required');
    assert.equal(process.env.ANYCHESS_STAGING_ANON_KEY?.includes('service_role'), false);
  });
});
