import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  activeLabConnectionCount,
  closeAllLabConnectionsStrict,
  closeLabConnectionStrict,
  nextLabConnectionId,
  readLabSqliteLog,
  registerLabConnection,
  withLabSqliteGate,
} from '../labSqliteGate.ts';
import { createRequire } from 'node:module';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const require = createRequire(import.meta.url);
const { resolveAndroidVariant } = require('../../app/androidVariants.cjs');

describe('vc10 labSqliteGate serialization + close-before-delete contract', () => {
  it('serializes concurrent gate work for the same dbName', async () => {
    const db = 'lab_gate_test.db';
    const order: number[] = [];
    await Promise.all([
      withLabSqliteGate(db, 'a', async () => {
        order.push(1);
        await new Promise((r) => setTimeout(r, 30));
        order.push(2);
      }),
      withLabSqliteGate(db, 'b', async () => {
        order.push(3);
        order.push(4);
      }),
    ]);
    assert.deepEqual(order, [1, 2, 3, 4]);
  });

  it('tracks open/close and refuses closeAll when a close fails', async () => {
    const db = 'lab_gate_close.db';
    const id = nextLabConnectionId('t');
    let closed = false;
    registerLabConnection({
      id,
      dbName: db,
      openedAt: new Date().toISOString(),
      closedAt: null,
      purpose: 'test',
      close: async () => {
        closed = true;
      },
      usable: () => !closed,
    });
    assert.equal(activeLabConnectionCount(db), 1);
    await closeLabConnectionStrict(db, id);
    assert.equal(activeLabConnectionCount(db), 0);
    assert.equal(closed, true);

    const bad = nextLabConnectionId('bad');
    registerLabConnection({
      id: bad,
      dbName: db,
      openedAt: new Date().toISOString(),
      closedAt: null,
      purpose: 'fail-close',
      close: async () => {
        throw new Error('native_close_rejected');
      },
      usable: () => true,
    });
    await assert.rejects(
      () => closeAllLabConnectionsStrict(db),
      /storage_lab_close_all_failed|storage_lab_close_failed/,
    );
    const log = readLabSqliteLog(db);
    assert.ok(log.some((e) => e.event === 'close_failed'));
  });

  it('source: nativeSession never opens before delete on reset', () => {
    const src = readFileSync(join(mobileRoot, 'lib/storageLab/nativeSession.ts'), 'utf8');
    assert.match(src, /closeAllLabConnectionsStrict/);
    assert.match(src, /deleteLabDatabaseOrThrow/);
    // Reset path must close-all then delete — no open handle before wipe.
    const resetBlock = src.slice(src.indexOf('if (opts.reset)'));
    const deleteIdx = resetBlock.indexOf('deleteLabDatabaseOrThrow');
    const openIdx = resetBlock.indexOf('openRegisteredHandle');
    assert.ok(deleteIdx >= 0 && openIdx > deleteIdx, 'delete must precede open after reset');
    assert.doesNotMatch(src, /close\(\)\.catch\(\(\) => \{\}\)/);
    assert.doesNotMatch(src, /message\.slice\(0,\s*200\)/);
  });

  it('source: prepare arms and injects source only after reset', () => {
    const src = readFileSync(join(mobileRoot, 'lib/storageLab/forcedClose.ts'), 'utf8');
    const fn = src.slice(src.indexOf('export async function prepareAndHoldForcedClose'));
    const resetIdx = fn.indexOf('reset: true');
    const armIdx = fn.indexOf("flags.set(ARM_FLAG, '1')");
    const injectIdx = fn.indexOf('kv.inject(sourceKey');
    assert.ok(resetIdx >= 0 && armIdx > resetIdx, 'ARM_FLAG after reset');
    assert.ok(injectIdx > armIdx, 'source inject after arm, after reset');
    assert.match(fn, /clearStaleArmedFromFailedPrepare/);
    assert.match(src, /onProofReady/);
  });

  it('source: boot does not launch status+diagnose in parallel', () => {
    const src = readFileSync(
      join(mobileRoot, 'components/storageLab/StorageLabScreen.tsx'),
      'utf8',
    );
    assert.match(src, /Durable forced-close report first/);
    // Old parallel pattern must be gone.
    assert.doesNotMatch(
      src,
      /void readForcedCloseStatus\(\)[\s\S]{0,80}void diagnoseForcedCloseStall\(\)/,
    );
    // History must not overwrite a fresher durable forced report.
    assert.match(src, /if \(current\) return current/);
  });

  it('source: matrix / env / forced-close use distinct DB files', () => {
    const constants = readFileSync(join(mobileRoot, 'lib/storageLab/constants.ts'), 'utf8');
    assert.match(constants, /STORAGE_LAB_MATRIX_DB_NAME/);
    assert.match(constants, /STORAGE_LAB_ENV_PROBE_DB_NAME/);
    const runner = readFileSync(join(mobileRoot, 'lib/storageLab/nativeRunner.ts'), 'utf8');
    assert.match(runner, /STORAGE_LAB_MATRIX_DB_NAME/);
    assert.doesNotMatch(runner, /STORAGE_LAB_DB_NAME/);
    const env = readFileSync(join(mobileRoot, 'lib/storageLab/envProbe.ts'), 'utf8');
    assert.match(env, /STORAGE_LAB_ENV_PROBE_DB_NAME|ENV_PROBE_DB/);
    assert.match(env, /probeMemoryAvailability/);
  });

  it('bumps Storage Lab versionCode without touching preview/stable', () => {
    const lab = resolveAndroidVariant('storagelab');
    const preview = resolveAndroidVariant('preview');
    const stable = resolveAndroidVariant('stable');
    assert.ok(lab.expo.android.versionCode >= 10);
    assert.equal(preview.expo.android.versionCode, 30);
    assert.equal(stable.expo.android.versionCode, 8);
    assert.equal(lab.expo.android.package, 'com.anychess.storagelab');
  });
});
