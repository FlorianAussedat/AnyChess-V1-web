/** Local checks of campaign isolation and installation slots. No staging traffic. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inventory, marker, rememberInstallId, reserveSlot } from './remoteStaging/registry.ts';
import { scrub } from './remoteStaging/report.ts';
import { withApp } from './remoteStaging/world.ts';

const root = fileURLToPath(new URL('../../../../../', import.meta.url).href);

describe('Lot 05D.2B bis harness', () => {
  it('reuses one slot path and never shares it across accounts', () => {
    process.env.ANYCHESS_STAGING_STATE_DIR = mkdtempSync(join(tmpdir(), 'lot05d2b-state-'));
    process.env.ANYCHESS_REMOTE_CAMPAIGN_ID = 'local-proof';
    const first = reserveSlot('A', 'preview', 1);
    const again = reserveSlot('A', 'preview', 1);
    const other = reserveSlot('B', 'preview', 1);
    assert.equal(first.path, again.path);
    assert.notEqual(first.path, other.path);
    assert.equal(first.synthetic, true);
    assert.equal(inventory().counts['A-preview'], 1);
    assert.match(marker('Chez-A'), /^C03-local-proof-Chez-A$/);
    rememberInstallId(first.key, 'install-a');
    assert.throws(() => rememberInstallId(first.key, 'install-other'), /install id changed/);
    assert.throws(() => reserveSlot('A', 'preview', 9), /outside the plan/);
  });

  it('lets the same variant overlap and keeps a report free of secrets', async () => {
    let preview = 0;
    let dev = 0;
    await Promise.all([
      withApp('preview', async () => { preview += 1; await new Promise((r) => setTimeout(r, 30)); assert.equal(process.env.ANYCHESS_VARIANT, 'preview'); }),
      withApp('preview', async () => { preview += 1; assert.equal(process.env.EXPO_PUBLIC_ANYCHESS_VARIANT, 'preview'); }),
    ]);
    await withApp('dev', async () => { dev += 1; assert.equal(process.env.ANYCHESS_VARIANT, 'dev'); });
    assert.equal(preview, 2);
    assert.equal(dev, 1);
    assert.equal(scrub('token eyJhbGciOiJIUzI1NiJ9.aaa.bbb password=secret'), 'token [redacted-jwt] password=[redacted]');
  });

  it('refuses a positive summary when a required group is missing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lot05d2b-summary-'));
    writeFileSync(join(dir, 'results.jsonl'), `${JSON.stringify({ group: 'auth', name: 'session', status: 'passed', remote: true, ms: 1 })}\n`);
    const out = spawnSync('node', [join(root, 'scripts/lot05d2b/summarize-report.mjs')], {
      encoding: 'utf8',
      env: { ...process.env, ANYCHESS_STAGING_REPORT_DIR: dir, ANYCHESS_REMOTE_REQUIRED_GROUPS: 'all', ANYCHESS_REMOTE_CAMPAIGN_ID: 'local' },
    });
    assert.equal(out.status, 3);
    const summary = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8')) as { missingRequired: string[] };
    assert.ok(summary.missingRequired.includes('cleanup'));
  });
});
