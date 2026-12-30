/** Local checks of campaign isolation and installation slots. No staging traffic. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { inventory, marker, reserveSlot } from './remoteStaging/registry.ts';

describe('Lot 05D.2B bis harness', () => {
  it('reuses one slot path and never shares it across accounts', () => {
    process.env.ANYCHESS_STAGING_STATE_DIR = mkdtempSync(join(tmpdir(), 'lot05d2b-state-'));
    process.env.ANYCHESS_REMOTE_CAMPAIGN_ID = 'local-proof';
    const first = reserveSlot('A', 'preview', 1);
    const again = reserveSlot('A', 'preview', 1);
    const other = reserveSlot('B', 'preview', 1);
    assert.equal(first.path, again.path);
    assert.notEqual(first.path, other.path);
    assert.equal(inventory().counts['A-preview'], 1);
    assert.match(marker('Chez-A'), /^C03-local-proof-Chez-A$/);
  });
});
