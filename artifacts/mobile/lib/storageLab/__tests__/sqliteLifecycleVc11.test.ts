import assert from 'node:assert/strict';
import { describe, it, before, after } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  activeLabConnectionCount,
  nextLabConnectionId,
  registerLabConnection,
  syncOrCloseLabConnection,
  readLabSqliteLog,
  withLabSqliteGate,
} from '../labSqliteGate.ts';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { createSqliteGameLibraryRepository } from '../../gameLibrary/sqlite/createSqliteGameLibrary.ts';
import { migrateSynthetic } from '../../gameLibrary/sqlite/migrationCoordinator.ts';
import { createLabWorkspace, reopenLabWorkspace } from '../labWorkspace.ts';
import { createMemoryLabKv } from '../labKv.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../../cloud/syncableKeys.ts';
import { sourceKey } from '../../gameLibrary/sqlite/migrationSource.ts';
import { syntheticLibrary } from '../syntheticLibrary.ts';
import { buildConsolidatedReport, consolidatedToText } from '../report.ts';
import { classifyForcedCloseResume } from '../resumeClassification.ts';

const require = createRequire(import.meta.url);
const { resolveAndroidVariant } = require('../../app/androidVariants.cjs');
const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');

describe('vc11 double-close / reopen lifecycle (shared engine path)', () => {
  let prevClient: string | undefined;
  before(() => {
    prevClient = process.env.EXPO_PUBLIC_APP_CLIENT;
    process.env.EXPO_PUBLIC_APP_CLIENT = 'storagelab';
  });
  after(() => {
    if (prevClient === undefined) delete process.env.EXPO_PUBLIC_APP_CLIENT;
    else process.env.EXPO_PUBLIC_APP_CLIENT = prevClient;
  });

  it('syncOrClose marks externally closed handles without failing', async () => {
    const dbName = 'vc11_sync_close.db';
    const handle = NodeOpeningsSqlDatabase.open(':memory:');
    const id = nextLabConnectionId('ext');
    registerLabConnection({
      id,
      dbName,
      openedAt: new Date().toISOString(),
      closedAt: null,
      purpose: 'external-close',
      close: () => handle.close(),
      usable: () => handle.usable,
    });
    // Coordinator path: direct engine close before session.reopen.
    await handle.close();
    assert.equal(handle.usable, false);
    assert.equal(handle.nativeCloseState, 'closed');
    const outcome = await syncOrCloseLabConnection(dbName, id);
    assert.ok(outcome === 'synced_external' || outcome === 'already_closed' || outcome === 'closed');
    assert.equal(activeLabConnectionCount(dbName), 0);
    const log = readLabSqliteLog(dbName);
    assert.ok(
      log.some((e) => e.event === 'close_synced_external' || e.event === 'close'),
      'registry must record sync/close',
    );
  });

  it('idempotent close: second close after success is a no-op', async () => {
    const handle = NodeOpeningsSqlDatabase.open(':memory:');
    await handle.close();
    await handle.close();
    assert.equal(handle.nativeCloseState, 'closed');
  });

  it('true native close failure stays distinguishable (unknown)', async () => {
    const dbName = 'vc11_fail_close.db';
    const id = nextLabConnectionId('fail');
    registerLabConnection({
      id,
      dbName,
      openedAt: new Date().toISOString(),
      closedAt: null,
      purpose: 'fail',
      close: async () => {
        throw new Error('native_close_io_error');
      },
      usable: () => true,
    });
    await assert.rejects(
      () => syncOrCloseLabConnection(dbName, id),
      /storage_lab_close_failed/,
    );
    assert.ok(readLabSqliteLog(dbName).some((e) => e.event === 'close_failed'));
  });

  it('registered open → migrate → coordinator close → reopen → validate/publish', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vc11-lifecycle-'));
    const path = join(dir, 'lab.db');
    const owner = 'guest';
    const kv = createMemoryLabKv();
    await kv.setItem(StorageKeys.schemaVersion.key, '2');
    await kv.setItem(CLOUD_ACTIVE_USER_KEY, owner);
    await kv.inject(sourceKey, JSON.stringify(syntheticLibrary(20)));
    kv.locked = true;

    let handle = NodeOpeningsSqlDatabase.open(path);
    await createSqliteGameLibraryRepository(handle);
    await createLabWorkspace(handle, owner);
    const dbName = 'vc11_full.db';
    let connId = nextLabConnectionId('full');
    registerLabConnection({
      id: connId,
      dbName,
      openedAt: new Date().toISOString(),
      closedAt: null,
      purpose: 'full',
      close: () => handle.close(),
      usable: () => handle.usable,
    });

    const reopen = async () =>
      withLabSqliteGate(dbName, 'reopen', async () => {
        await syncOrCloseLabConnection(dbName, connId);
        handle = NodeOpeningsSqlDatabase.open(path);
        connId = nextLabConnectionId('reopen');
        registerLabConnection({
          id: connId,
          dbName,
          openedAt: new Date().toISOString(),
          closedAt: null,
          purpose: 'reopen',
          close: () => handle.close(),
          usable: () => handle.usable,
        });
        await reopenLabWorkspace(handle, owner);
        return handle;
      });

    const captures: string[] = [];
    await migrateSynthetic({
      owner,
      kv,
      db: handle,
      labKind: 'android_storage_lab',
      reopen,
      labCapture: (info) => {
        captures.push(`${info.phase}:${info.originalMessage}`);
      },
    });

    assert.equal(handle.usable, true);
    const games =
      (await handle.getFirst<{ n: number }>('SELECT COUNT(*) n FROM games'))?.n ?? 0;
    assert.equal(games, 20);
    await syncOrCloseLabConnection(dbName, connId);
    assert.equal(activeLabConnectionCount(dbName), 0);
    assert.equal(captures.length, 0, 'no labCapture on success');
    rmSync(dir, { recursive: true, force: true });
  });

  it('resume from validating journal is not a new physical proof at end cursor', () => {
    const c = classifyForcedCloseResume({
      resumeStartCursor: 202,
      preInterruptCursor: 100,
      interruptCount: 1,
      preInterruptProofs: [{ cursor: 100, postCommitVerified: true }],
      published: true,
      games: 202,
      expectedGames: 202,
    });
    assert.equal(c.physicalInterruptValidated, true);
    assert.equal(c.resumedNotFromZero, true);
    // Physical proof remains the durable cursor 100 — classifying end cursor as resume start is OK
    // as long as we do not invent a second physical proof (proofs length stays 1).
    assert.equal(c.kind, 'physical_resume_after_validated_batch');
  });

  it('durable forced report beats historical export wording', () => {
    const text = consolidatedToText(
      buildConsolidatedReport({
        versionCode: 11,
        forcedClose: {
          kind: 'anychess.storage_lab.forced_close.v1',
          failureKind: 'physical_force_stop',
          distinctFromSimulated: true,
          size: 202,
          owner: 'guest',
          generatedAt: new Date().toISOString(),
          preInterruptProofs: [
            {
              capturedAt: new Date().toISOString(),
              stage: 'after_commit',
              cursor: 100,
              operationId: 'op-vc10',
              games: 97,
              counters: null,
              digests: { source: null, target: null },
              interruptIndex: 1,
              postCommitVerified: true,
            },
          ],
          failedAttempts: [
            {
              at: new Date().toISOString(),
              kind: 'resume',
              operationId: 'op-vc10',
              journalState: 'copying',
              cursor: 100,
              safeFailureCode: 'unreadable',
              labCapture: {
                phase: 'closed',
                functionName: 'reopen',
                cursor: 207,
                operationId: 'op-vc10',
                elapsedMs: 1,
                originalName: 'Error',
                originalMessage: 'storage_lab_close_failed:lab-x:sqlite_handle_expired',
                stack: null,
                connectionId: 'lab-x',
              },
              connectionId: 'lab-x',
              detail: 'closed/reopen: storage_lab_close_failed',
            },
          ],
          lastResume: null,
          status: {
            armed: true,
            lastStage: 'closed',
            lastCursor: 207,
            operationId: 'op-vc10',
            interruptCount: 1,
            backend: 'async_v1',
            games: 97,
            integrityCheck: null,
            digests: { source: null, target: null },
            journalState: 'copying',
          },
          stall: null,
        },
      }),
    );
    assert.match(text, /Preuves after_commit durables: 1/);
    assert.match(text, /cursor=100/);
    assert.match(text, /Tentatives échouées: 1/);
    assert.match(text, /preuve enregistrée — reprise non complétée/);
    assert.doesNotMatch(text, /reprise ok/);
  });

  it('source: nativeSession.reopen uses syncOrCloseLabConnection', () => {
    const src = readFileSync(join(mobileRoot, 'lib/storageLab/nativeSession.ts'), 'utf8');
    assert.match(src, /syncOrCloseLabConnection/);
    const reopen = src.slice(src.indexOf('reopen: async'));
    assert.match(reopen, /syncOrCloseLabConnection/);
    assert.doesNotMatch(
      reopen.slice(0, 400),
      /closeLabConnectionStrict\(dbName, currentId\)/,
    );
  });

  it('versionCode is ≥11 (vc11 reopen baseline; vc12+ may bump)', () => {
    assert.ok(resolveAndroidVariant('storagelab').expo.android.versionCode >= 11);
  });
});
