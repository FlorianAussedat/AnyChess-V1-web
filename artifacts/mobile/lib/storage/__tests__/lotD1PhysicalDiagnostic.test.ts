/**
 * Lot D1 — permanent reproductions for the physical diagnostic.
 * Assertions check measured results and runtime behavior.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../KeyValueStorage.ts';
import { AsyncKeyValueStorage } from '../AsyncKeyValueStorage.ts';
import { inspectStorage } from '../storageDiagnostics.ts';
import { runPhysicalDiagnostic } from '../physicalDiagnostic.ts';
import {
  copyDiagnosticReport,
  physicalDiagnosticText,
} from '../physicalDiagnosticText.ts';
import {
  probePhysicalStorage,
  type NativeFileApi,
} from '../physicalStorageProbe.ts';
import { parseSqliteHeader } from '../sqliteHeader.ts';
import { SYNCABLE_STORAGE_KEYS, CLOUD_SESSION_KEY } from '../../cloud/syncableKeys.ts';
import { PREVIEW_ASYNC_STORAGE_CEILING_BYTES } from '../storageCauseAnalysis.ts';

const ROOT_KEY = SYNCABLE_STORAGE_KEYS[0]!;
const BLOCK = 'anychess.storage.pool.v1.chunks.activeblock.0';

function sharedRoot(block: string, length: number, hash: number): string {
  return (
    '@anychess/shared-documents/1:' +
    JSON.stringify({
      value: { parts: [{ key: block, length, hash }], length, hash },
    })
  );
}

function sqliteHeader(pageSize: number, pageCount: number, freelist: number): Uint8Array {
  const bytes = new Uint8Array(100);
  const magic = 'SQLite format 3\0';
  for (let i = 0; i < magic.length; i++) bytes[i] = magic.charCodeAt(i);
  bytes[16] = (pageSize >> 8) & 0xff;
  bytes[17] = pageSize & 0xff;
  bytes[28] = (pageCount >>> 24) & 0xff;
  bytes[29] = (pageCount >>> 16) & 0xff;
  bytes[30] = (pageCount >>> 8) & 0xff;
  bytes[31] = pageCount & 0xff;
  bytes[36] = (freelist >>> 24) & 0xff;
  bytes[37] = (freelist >>> 16) & 0xff;
  bytes[38] = (freelist >>> 8) & 0xff;
  bytes[39] = freelist & 0xff;
  return bytes;
}

function measuredProbe() {
  return async () => ({
    status: 'measured' as const,
    freeBytes: 12_000_000,
    freeStatus: 'measured' as const,
    configuredQuotaBytes: PREVIEW_ASYNC_STORAGE_CEILING_BYTES,
    measuredQuotaBytes: null,
    quotaKind: 'configured' as const,
    asyncStorage: [
      {
        name: 'RKStorage',
        directoryKind: 'asyncStorage' as const,
        file: { status: 'measured' as const, bytes: 4096 },
        wal: { status: 'absent' as const },
        shm: { status: 'absent' as const },
        journal: { status: 'absent' as const },
        header: {
          status: 'measured' as const,
          pageSize: 4096,
          pageCount: 1,
          freelistCount: 0,
          maxPageCount: null,
        },
        opened: false as const,
      },
    ],
    expoSqlite: [],
    probedDirectories: ['/data/user/0/app/databases'],
    sqliteOpenCalls: 0 as const,
    errors: [],
  });
}

describe('Lot D1 physical diagnostic', () => {
  it('measures physical bytes from the raw backend and does not trust a logical adapter', async () => {
    const physical = new MemoryKeyValueStorage();
    await physical.setItem(BLOCK, 'PHYSICAL_BLOCK_BYTES_XXXX');
    await physical.setItem(ROOT_KEY, sharedRoot(BLOCK, 24, 0));
    const logical = {
      getAllKeys: async () => [ROOT_KEY],
      getItem: async (key: string) =>
        key === ROOT_KEY ? 'LOGICAL_DOCUMENT_CONTENT' : null,
      setItem: async () => {},
      removeItem: async () => {},
    };

    const physicalReport = await runPhysicalDiagnostic(physical, {
      probe: measuredProbe(),
    });
    const logicalInspect = await inspectStorage(logical);
    const logicalAsPhysical = await runPhysicalDiagnostic(logical, {
      probe: measuredProbe(),
    });
    const reconstructing = new AsyncKeyValueStorage(physical);
    let reconstructed: string | null = null;
    try {
      reconstructed = await reconstructing.getItem(ROOT_KEY);
    } catch {
      reconstructed = null;
    }

    assert.ok((physicalReport.facts.physicalValueBytes ?? 0) > 24);
    assert.equal(physicalReport.facts.blockCount, 1);
    assert.equal(physicalReport.facts.referencedBlockCount, 1);
    assert.equal(logicalInspect.blocks.count, 0);
    assert.equal(logicalInspect.measuredPhysicalValueBytes, 24);
    assert.equal(logicalAsPhysical.facts.blockCount, 0);
    assert.notEqual(reconstructed, await physical.getItem(ROOT_KEY));
    assert.equal((await physical.getItem(ROOT_KEY))?.startsWith('@anychess/shared-documents/1:'), true);
    assert.notEqual(
      logicalAsPhysical.facts.physicalValueBytes,
      physicalReport.facts.physicalValueBytes,
    );
    assert.notEqual(physicalReport.facts.databaseFileBytes, physicalReport.facts.physicalValueBytes);
    assert.equal(physicalReport.facts.databaseFileBytes, 4096);
  });

  it('never classifies an active block as an unused candidate', async () => {
    const raw = new MemoryKeyValueStorage();
    await raw.setItem(BLOCK, 'DATA');
    await raw.setItem(ROOT_KEY, sharedRoot(BLOCK, 4, 1));
    const report = await runPhysicalDiagnostic(raw, { probe: measuredProbe() });
    assert.equal(report.facts.referencedBlockCount, 1);
    assert.equal(report.facts.unreferencedCandidateCount, 0);
    assert.equal(report.facts.protectedBlockCount, 1);

    const broken = new MemoryKeyValueStorage();
    await broken.setItem(BLOCK, 'DATA');
    await broken.setItem(
      ROOT_KEY,
      '@anychess/shared-documents/1:{not-json',
    );
    const uncertain = await runPhysicalDiagnostic(broken, { probe: measuredProbe() });
    assert.equal(uncertain.facts.inventoryComplete, false);
    assert.equal(uncertain.facts.unreferencedCandidateCount, null);
    assert.equal(uncertain.facts.protectedBlockCount, 1);
    assert.equal(uncertain.facts.cleanupAllowed, false);
    assert.notEqual(uncertain.status, 'complete');
  });

  it('pairs SQLITE_FULL with a hypothesis computed after the collected failure', async () => {
    const raw = new MemoryKeyValueStorage();
    await raw.setItem('anychess.userPreferences', 'prefs');
    const storage = new AsyncKeyValueStorage(raw);
    raw.setItem = async () => {
      throw new Error('SQLITE_FULL database or disk is full');
    };
    await assert.rejects(() => storage.setItem('anychess.userPreferences', 'abc'));

    const report = await runPhysicalDiagnostic(storage, {
      probe: measuredProbe(),
      readLastFailure: () => storage.lastStorageFailure(),
    });
    assert.equal(report.lastFailure?.kind, 'local_quota');
    assert.equal(
      report.hypotheses.some((row) => row.code === 'no_recent_failure'),
      false,
    );
    assert.equal(
      report.hypotheses.some((row) => row.code === 'sqlite_full_cause_unconfirmed'),
      true,
    );
    assert.equal(
      report.hypotheses.some((row) => row.code === 'sqlite_full_quota_pressure'),
      false,
    );
    const text = physicalDiagnosticText(report);
    assert.match(text, /section:hypotheses/);
    assert.match(text, /sqlite_full_cause_unconfirmed/);
    assert.doesNotMatch(text, /no_recent_failure/);
  });

  it('ends a hung read, probe or owner-like source within the deadline and ignores late results', async () => {
    const hungRead = {
      getAllKeys: async () => ['anychess.userPreferences'],
      getItem: () => new Promise<string | null>(() => {}),
      setItem: async () => {},
      removeItem: async () => {},
    };
    const startedRead = Date.now();
    const readReport = await runPhysicalDiagnostic(hungRead, {
      deadlineMs: 40,
      probe: measuredProbe(),
    });
    assert.ok(Date.now() - startedRead < 1000);
    assert.equal(readReport.status === 'partial' || readReport.status === 'unavailable', true);
    assert.equal(readReport.errors.some((error) => error.status === 'timeout'), true);

    const raw = new MemoryKeyValueStorage();
    const startedProbe = Date.now();
    let lateApplied = false;
    const probeReport = await runPhysicalDiagnostic(raw, {
      deadlineMs: 40,
      probe: () =>
        new Promise((resolve) => {
          setTimeout(() => {
            lateApplied = true;
            void measuredProbe()().then(resolve);
          }, 200);
        }),
    });
    assert.ok(Date.now() - startedProbe < 1000);
    assert.equal(probeReport.errors.some((error) => error.source === 'probe' && error.status === 'timeout'), true);
    assert.equal(probeReport.facts.databaseFileBytes, null);
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(lateApplied, true);
    assert.equal(probeReport.facts.databaseFileBytes, null);

    const startedOwner = Date.now();
    const ownerHung = {
      getAllKeys: () => new Promise<string[]>(() => {}),
      getItem: async () => null,
      setItem: async () => {},
      removeItem: async () => {},
    };
    const ownerReport = await runPhysicalDiagnostic(ownerHung, {
      deadlineMs: 40,
      probe: measuredProbe(),
    });
    assert.ok(Date.now() - startedOwner < 1000);
    assert.notEqual(ownerReport.status, 'complete');
    assert.equal(ownerReport.errors.some((error) => error.source === 'enumerate'), true);
  });

  it('does not declare a missing enumeration source complete', async () => {
    const raw = new MemoryKeyValueStorage();
    await raw.setItem('anychess.userPreferences', 'prefs');
    const missing = {
      getItem: (key: string) => raw.getItem(key),
      setItem: (key: string, value: string) => raw.setItem(key, value),
      removeItem: (key: string) => raw.removeItem(key),
    };
    const report = await runPhysicalDiagnostic(missing, { probe: measuredProbe() });
    assert.notEqual(report.status, 'complete');
    assert.equal(report.facts.inventoryComplete, false);
    assert.equal(report.facts.keyCount, null);
    assert.equal(report.errors.some((error) => error.source === 'enumerate' && error.status === 'unavailable'), true);
    assert.equal(report.facts.cleanupAllowed, false);
  });

  it('calls getInfoAsync with the native Expo arity and measures real database paths', async () => {
    const calls: Array<{ uri: string; argc: number; options: unknown }> = [];
    const header = sqliteHeader(4096, 3, 1);
    const files = new Map<string, { size: number; header?: Uint8Array }>([
      ['file:///data/user/0/com.anychess.preview/databases/RKStorage', { size: 8192, header }],
      ['file:///data/user/0/com.anychess.preview/databases/RKStorage-wal', { size: 1024 }],
      ['file:///data/user/0/com.anychess.preview/databases/RKStorage-shm', { size: 32 }],
      ['file:///data/user/0/com.anychess.preview/files/SQLite/anychess_openings_v1.db', { size: 2048, header }],
    ]);
    const api: NativeFileApi = {
      documentDirectory: 'file:///data/user/0/com.anychess.preview/files/',
      getInfoAsync: async function (uri: string, options?: object) {
        calls.push({ uri, argc: arguments.length, options });
        if (arguments.length < 2 || options == null || typeof options !== 'object') {
          throw new Error('native getInfoAsync arity');
        }
        const hit = files.get(uri);
        return hit ? { exists: true, size: hit.size } : { exists: false };
      },
      readAsStringAsync: async (uri, options) => {
        assert.equal(options.encoding, 'base64');
        assert.equal(options.length, 100);
        const hit = files.get(uri);
        if (!hit?.header) throw new Error('missing header');
        return Buffer.from(hit.header).toString('base64');
      },
      getFreeDiskStorageAsync: async () => 50_000_000,
    };
    let opens = 0;
    const report = await probePhysicalStorage({
      files: api,
      configuredQuotaBytes: PREVIEW_ASYNC_STORAGE_CEILING_BYTES,
      sqlite: {
        defaultDatabaseDirectory: '/data/user/0/com.anychess.preview/files/SQLite',
        openDatabaseAsync: async () => {
          opens += 1;
          throw new Error('must not open');
        },
        deleteDatabaseAsync: async () => {
          opens += 1;
          throw new Error('must not delete');
        },
      },
    });
    assert.equal(calls.every((call) => call.argc >= 2 && call.options && typeof call.options === 'object'), true);
    assert.equal(report.asyncStorage.find((db) => db.name === 'RKStorage')?.file.bytes, 8192);
    assert.equal(report.asyncStorage.find((db) => db.name === 'RKStorage')?.wal.bytes, 1024);
    assert.equal(report.asyncStorage.find((db) => db.name === 'RKStorage')?.shm.bytes, 32);
    assert.equal(report.asyncStorage.find((db) => db.name === 'RKStorage')?.header.pageCount, 3);
    assert.equal(report.asyncStorage.find((db) => db.name === 'RKStorage')?.header.freelistCount, 1);
    assert.equal(report.expoSqlite.find((db) => db.name === 'anychess_openings_v1.db')?.file.bytes, 2048);
    assert.equal(report.freeBytes, 50_000_000);
    assert.equal(report.quotaKind, 'configured');
    assert.equal(report.measuredQuotaBytes, null);
    assert.equal(report.sqliteOpenCalls, 0);
    assert.equal(opens, 0);
    assert.equal(parseSqliteHeader(header).pageSize, 4096);
  });

  it('never reads session secrets and keeps PGN, identifiers and tokens out of the export', async () => {
    let sessionReads = 0;
    const raw = new MemoryKeyValueStorage();
    await raw.setItem(CLOUD_SESSION_KEY, 'SECRET_TOKEN_VALUE');
    await raw.setItem(ROOT_KEY, 'PRIVATE_PGN_CONTENT 1. e4 e5');
    await raw.setItem('anychess.cloud.activeUser.v1', 'owner-private-id');
    const storage = {
      getAllKeys: () => raw.getAllKeys(),
      getItem: async (key: string) => {
        if (key === CLOUD_SESSION_KEY) sessionReads += 1;
        return raw.getItem(key);
      },
      setItem: (key: string, value: string) => raw.setItem(key, value),
      removeItem: (key: string) => raw.removeItem(key),
    };
    const report = await runPhysicalDiagnostic(storage, { probe: measuredProbe() });
    const text = physicalDiagnosticText(report);
    assert.equal(sessionReads, 0);
    assert.equal(report.facts.sessionSecretsRead, 0);
    assert.equal(report.facts.skippedSensitiveRows, 1);
    assert.doesNotMatch(text, /SECRET_TOKEN_VALUE|PRIVATE_PGN_CONTENT|owner-private-id|anychess\.repertoire/);
    const copied = await copyDiagnosticReport(text, async () => true);
    assert.equal(copied.confirmed, true);
  });

  it('reports a degraded database as corrupt without opening or deleting it', async () => {
    let opens = 0;
    let deletes = 0;
    const corrupt = new Uint8Array(100);
    corrupt[0] = 1;
    const files: NativeFileApi = {
      documentDirectory: 'file:///data/user/0/com.anychess.preview/files/',
      getInfoAsync: async (uri, options) => {
        assert.equal(typeof options, 'object');
        if (uri.endsWith('/databases/RKStorage')) return { exists: true, size: 100 };
        return { exists: false };
      },
      readAsStringAsync: async () => Buffer.from(corrupt).toString('base64'),
      getFreeDiskStorageAsync: async () => 1,
    };
    const report = await probePhysicalStorage({
      files,
      configuredQuotaBytes: PREVIEW_ASYNC_STORAGE_CEILING_BYTES,
      sqlite: {
        defaultDatabaseDirectory: '/data/user/0/com.anychess.preview/files/SQLite',
        openDatabaseAsync: async () => {
          opens += 1;
          return {};
        },
        deleteDatabaseAsync: async () => {
          deletes += 1;
        },
      },
    });
    const rk = report.asyncStorage.find((db) => db.name === 'RKStorage');
    assert.equal(rk?.file.status, 'measured');
    assert.equal(rk?.header.status, 'corrupt');
    assert.equal(rk?.opened, false);
    assert.equal(opens, 0);
    assert.equal(deletes, 0);
    assert.equal(report.errors.some((error) => error.status === 'corrupt'), true);
  });

  it('publishes a partial report before the scan finishes and performs zero writes', async () => {
    const raw = new MemoryKeyValueStorage();
    await raw.setItem('anychess.userPreferences', 'prefs');
    let writes = 0;
    const storage = {
      getAllKeys: () => raw.getAllKeys(),
      getItem: (key: string) => raw.getItem(key),
      setItem: async () => {
        writes += 1;
      },
      removeItem: async () => {
        writes += 1;
      },
    };
    const partials: string[] = [];
    const report = await runPhysicalDiagnostic(storage, {
      probe: measuredProbe(),
      onPartial: (partial) => partials.push(partial.status),
    });
    assert.ok(partials.length >= 2);
    assert.equal(partials[0], 'partial');
    assert.equal(writes, 0);
    assert.equal(report.facts.writes, 0);
    assert.equal(report.readOnly, true);
  });
});
