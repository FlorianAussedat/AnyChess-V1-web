/**
 * Reader load must finish while a deferred save is still waiting on its timer.
 * The parent process supervises the child; a timeout on the child thread would
 * itself be blocked by the starvation this test detects.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');

function runProbe(): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        '--experimental-strip-types',
        '--import',
        './scripts/register-tsx-loader.mjs',
        'lib/sqlitePreview/__tests__/readerLoadProgress.probe.ts',
      ],
      { cwd: mobileRoot, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      output += String(chunk);
    });
    const killer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`reader load probe exceeded 4000ms\n${output}`));
    }, 4000);
    child.on('error', (error) => {
      clearTimeout(killer);
      reject(error);
    });
    child.on('exit', (code) => {
      clearTimeout(killer);
      resolve({ code, output });
    });
  });
}

describe('SQLite preview reader load progress', () => {
  it('finishes a read of another game while a deferred save timer is pending', async () => {
    const result = await runProbe();
    assert.equal(result.code, 0, result.output);
    assert.match(result.output, /reader-load-progress-ok/);
  });
});
