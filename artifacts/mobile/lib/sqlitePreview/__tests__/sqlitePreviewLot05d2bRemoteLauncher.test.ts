/** Local checks of the remote launcher. No staging traffic. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../../../', import.meta.url).href);
const launcher = join(root, 'scripts/lot05d2b/remote-staging.sh');

function run(env: Record<string, string>, args: string[] = []) {
  return spawnSync('bash', [launcher, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
}

describe('Lot 05D.2B remote launcher', () => {
  it('stays closed without the explicit staging lock', () => {
    const out = run({ ANYCHESS_REMOTE_SYNC_STAGING: '' });
    assert.equal(out.status, 2);
    assert.match(out.stderr, /closed/);
  });

  it('refuses the main project and the paused project', () => {
    const main = run({
      ANYCHESS_REMOTE_SYNC_STAGING: '1',
      ANYCHESS_STAGING_PROJECT_REF: 'zqfxnzwtptepulmgpxhb',
      ANYCHESS_STAGING_SUPABASE_URL: 'https://zqfxnzwtptepulmgpxhb.supabase.co',
    });
    assert.equal(main.status, 2);
    const paused = run({
      ANYCHESS_REMOTE_SYNC_STAGING: '1',
      ANYCHESS_STAGING_PROJECT_REF: 'ennjmfxmjqkxqmjazqqy',
      ANYCHESS_STAGING_SUPABASE_URL: 'https://ennjmfxmjqkxqmjazqqy.supabase.co',
    });
    assert.equal(paused.status, 2);
  });

  it('reports blocked scenarios when the publishable key is missing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lot05d2b-report-'));
    const out = run({
      ANYCHESS_REMOTE_SYNC_STAGING: '1',
      ANYCHESS_STAGING_PROJECT_REF: 'ovpjzkkqoecqrrvxpygf',
      ANYCHESS_STAGING_SUPABASE_URL: 'https://ovpjzkkqoecqrrvxpygf.supabase.co',
      ANYCHESS_STAGING_ANON_KEY: '',
      ANYCHESS_STAGING_REPORT_DIR: dir,
      ANYCHESS_REMOTE_STAGING_GROUP: 'environment',
    }, ['environment']);
    assert.equal(out.status, 3, `${out.stderr}\n${out.stdout.slice(-500)}`);
    const runDir = join(dir, readdirSync(dir).find((name) => statSync(join(dir, name)).isDirectory())!);
    const summary = JSON.parse(readFileSync(join(runDir, 'summary.json'), 'utf8')) as { remotePassed: number; blocked: number; results: unknown[] };
    assert.equal(summary.remotePassed, 0);
    assert.ok(summary.blocked >= 1, JSON.stringify(summary));
    const again = run({
      ANYCHESS_REMOTE_SYNC_STAGING: '1',
      ANYCHESS_STAGING_PROJECT_REF: 'ovpjzkkqoecqrrvxpygf',
      ANYCHESS_STAGING_SUPABASE_URL: 'https://ovpjzkkqoecqrrvxpygf.supabase.co',
      ANYCHESS_STAGING_ANON_KEY: '',
      ANYCHESS_STAGING_REPORT_DIR: dir,
      ANYCHESS_REMOTE_STAGING_GROUP: 'environment',
    }, ['environment']);
    assert.equal(again.status, 3);
    assert.equal(readdirSync(dir).filter((name) => statSync(join(dir, name)).isDirectory()).length, 2);
  });
});
