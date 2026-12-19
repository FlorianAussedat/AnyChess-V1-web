/**
 * Permanent counterexamples from the D1–D7 counter-audit.
 * These assertions describe the safe behaviour required before a Preview vc33 candidate.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AsyncKeyValueStorage } from '../AsyncKeyValueStorage.ts';
import { MemoryKeyValueStorage } from '../KeyValueStorage.ts';
import {
  BLOCK_COLLECTION_JOURNAL_KEY,
  planBlockCollection,
  resumeInterruptedBlockCollection,
} from '../blockLifecycle.ts';
import { runPhysicalDiagnostic } from '../physicalDiagnostic.ts';
import { runSharedPhysicalDiagnostic } from '../runSharedPhysicalDiagnostic.ts';
import { StorageKeys } from '../StorageKeys.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../../cloud/syncableKeys.ts';
import { CLOUD_SESSION_EPOCH_KEY } from '../../cloud/accountSession.ts';
import {
  setFileTransferRuntimeForTests,
  type FileTransferRuntime,
} from '../../files/chessFileTransfer.ts';
import { createPersonalBackup } from '../../personalBackup/createBackup.ts';
import {
  readRecoverablePersonalBackup,
  writePersonalBackupCreateArtifact,
} from '../../personalBackup/createArtifact.ts';
import { createAndOfferPersonalBackup, recoverAndOfferPersonalBackup } from '../../personalBackup/backupFlow.ts';
import { decodeAndValidateBackup } from '../../personalBackup/format.ts';
import { compareOverlayContent } from '../../../ci/preview-overlay/compare-overlay-content.mjs';
import {
  __resetPersonalBackupBootGateForTests,
  runPersonalBackupBootGate,
} from '../../personalBackup/bootResume.ts';
import { utf8ByteLength } from '../../personalBackup/integrity.ts';
import type { NativeFiles } from '../../files/nativeFiles.ts';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');

afterEach(() => {
  setFileTransferRuntimeForTests(null);
});

let noiseState = 43;
function noise(length: number): string {
  let text = '';
  while (text.length < length) {
    noiseState = (Math.imul(noiseState, 1664525) + 1013904223) >>> 0;
    text += String.fromCharCode(33 + ((noiseState >>> 16) % 90));
  }
  return text;
}

async function seed(owner: string, marker: string) {
  const storage = new MemoryKeyValueStorage();
  await storage.setItem(CLOUD_ACTIVE_USER_KEY, owner);
  await storage.setItem(
    StorageKeys.repertoires.key,
    JSON.stringify({
      version: 2,
      folders: [{ id: 'root', name: 'Root', parentId: null }],
      files: [{
        id: marker,
        filename: `${marker}.pgn`,
        pgnText: '1. e4 e5 *',
        folderId: 'root',
        importedAt: '2026-01-01',
      }],
    }),
  );
  return storage;
}

function measuredProbe(freeBytes = 1) {
  return async () => ({
    status: 'measured' as const,
    freeBytes,
    freeStatus: 'measured' as const,
    configuredQuotaBytes: 32,
    measuredQuotaBytes: null,
    quotaKind: 'configured' as const,
    asyncStorage: [],
    expoSqlite: [],
    probedDirectories: [],
    sqliteOpenCalls: 0 as const,
    errors: [],
  });
}

function diskRuntime(disk: Map<string, string>, share = true): FileTransferRuntime {
  return {
    platform: 'android',
    files: {
      documentDirectory: 'file:///docs/',
      cacheDirectory: 'file:///cache/',
      writeAsStringAsync: async (uri: string, value: string) => {
        disk.set(uri, value);
      },
      readAsStringAsync: async (uri: string) => {
        const value = disk.get(uri);
        if (value == null) throw new Error('missing');
        return value;
      },
      getInfoAsync: async (uri: string) => ({ exists: disk.has(uri) }),
      makeDirectoryAsync: async () => undefined,
      readDirectoryAsync: async () => [],
      deleteAsync: async () => undefined,
      requestDirectoryPermissionsAsync: async () => ({
        granted: true,
        directoryUri: 'content://drive/folder',
      }),
      createSAFFileAsync: async (_dir: string, name: string) => `content://drive/folder/${name}`,
    } as FileTransferRuntime['files'],
    shareText: async () => 'shared',
    shareFile: share ? async () => 'shared' : undefined,
    copyText: async () => true,
  };
}

describe('vc33 stabilisation counterexamples', () => {
  it('C1 keeps a reused block readable when another root publishes during release', async () => {
    const raw = new MemoryKeyValueStorage();
    const storage = new AsyncKeyValueStorage(raw);
    const keyA = StorageKeys.repertoires.key;
    const keyB = StorageKeys.gameLibrary.key;
    const first = noise(24000);
    const second = noise(24000);
    await storage.setItem(keyA, first);
    let release!: () => void;
    let seen!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      seen = resolve;
    });
    const write = raw.setItem.bind(raw);
    raw.setItem = async (key, value) => {
      if (key === keyB) {
        seen();
        await hold;
      }
      await write(key, value);
    };
    const flight = storage.setItem(keyB, first);
    await started;
    await storage.setItem(keyA, second);
    release();
    await flight;
    assert.equal(await storage.getItem(keyB), first);
    assert.equal(await storage.getItem(keyA), second);
  });

  it('M5 refuses a null root, a missing chunk, and an empty collection journal', async () => {
    const raw = new MemoryKeyValueStorage();
    const storage = new AsyncKeyValueStorage(raw);
    await storage.setItem(StorageKeys.repertoires.key, noise(24000));
    const chunk = (await raw.getAllKeys()).find((key) => key.includes('.v1.chunks.'));
    assert.ok(chunk);
    const read = raw.getItem.bind(raw);
    raw.getItem = async (key) => (key === StorageKeys.repertoires.key ? null : read(key));
    const nullPlan = await planBlockCollection(raw);
    assert.equal(nullPlan.inventoryComplete, false);
    assert.deepEqual(nullPlan.candidates, []);
    raw.getItem = read;
    await raw.removeItem(chunk!);
    const missing = await planBlockCollection(raw);
    assert.equal(missing.inventoryComplete, false);
    assert.deepEqual(missing.candidates, []);
  });

  it('M5 refuses an empty collection journal and deletes nothing', async () => {
    const raw = new MemoryKeyValueStorage();
    await raw.setItem('anychess.storage.pool.v1.chunks.orphan.0', 'orphan');
    await raw.setItem(BLOCK_COLLECTION_JOURNAL_KEY, '{}');
    const resumed = await resumeInterruptedBlockCollection(raw);
    assert.deepEqual(resumed.deleted, []);
    assert.equal(await raw.getItem('anychess.storage.pool.v1.chunks.orphan.0'), 'orphan');
  });

  it('C1 and M5 boot resume deletes nothing', async () => {
    const raw = new MemoryKeyValueStorage();
    await raw.setItem('anychess.storage.pool.v1.chunks.orphan.0', 'orphan');
    await raw.setItem(BLOCK_COLLECTION_JOURNAL_KEY, '{}');
    __resetPersonalBackupBootGateForTests();
    const gate = await runPersonalBackupBootGate(raw);
    assert.equal(gate.status, 'ready');
    assert.equal(await raw.getItem('anychess.storage.pool.v1.chunks.orphan.0'), 'orphan');
  });

  it('C2 refuses share when the account changes during cache listing, including A to B to A', async () => {
    for (const back of [false, true]) {
      const raw = await seed('A', 'alpha');
      const storage = new AsyncKeyValueStorage(raw);
      const disk = new Map<string, string>();
      const runtime = diskRuntime(disk);
      delete runtime.files!.requestDirectoryPermissionsAsync;
      delete runtime.files!.createSAFFileAsync;
      let shared = 0;
      runtime.files!.readDirectoryAsync = async () => {
        await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'B');
        if (back) await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'A');
        return [];
      };
      runtime.shareFile = async () => {
        shared += 1;
        return 'shared';
      };
      setFileTransferRuntimeForTests(runtime);
      const flow = await createAndOfferPersonalBackup({
        storage,
        includeScore: false,
        requireArtifact: true,
      });
      assert.equal(flow.create, 'ok');
      assert.equal(shared, 0);
      assert.notEqual(flow.share, 'sharedFile');
    }
  });

  it('C2 refuses share when the account changes while native sharing becomes ready', async () => {
    const raw = await seed('A', 'alpha');
    const storage = new AsyncKeyValueStorage(raw);
    const disk = new Map<string, string>();
    const runtime = diskRuntime(disk);
    delete runtime.files!.requestDirectoryPermissionsAsync;
    delete runtime.files!.createSAFFileAsync;
    let shared = 0;
    runtime.ensureShareReady = async () => {
      await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'B');
      return true;
    };
    runtime.shareFile = async () => {
      shared += 1;
      return 'shared';
    };
    setFileTransferRuntimeForTests(runtime);
    const flow = await createAndOfferPersonalBackup({
      storage,
      includeScore: false,
      requireArtifact: true,
    });
    assert.equal(flow.create, 'ok');
    assert.equal(shared, 0);
    assert.notEqual(flow.share, 'sharedFile');
  });

  it('C3 product diagnostic does not enumerate AsyncStorage', async () => {
    let enumerated = 0;
    const storage = {
      getItem: async () => {
        throw new Error('destructive-open');
      },
      setItem: async () => undefined,
      removeItem: async () => undefined,
      getAllKeys: async () => {
        enumerated += 1;
        throw new Error('destructive-open');
      },
    };
    const report = await runSharedPhysicalDiagnostic({
      storage,
      probe: measuredProbe(),
    });
    assert.equal(enumerated, 0);
    assert.equal(report.facts.inventoryComplete, false);
    assert.equal(report.readOnly, true);
  });

  it('M1 creates the owner folder on a filesystem that requires the parent', async () => {
    const root = await mkdtemp(join(tmpdir(), 'anychess-m1-'));
    const disk = new Map<string, string>();
    const runtime = diskRuntime(disk);
    const base = `file://${root}/`;
    (runtime.files as NativeFiles & { documentDirectory?: string }).documentDirectory = base;
    runtime.files!.makeDirectoryAsync = async (uri: string) => {
      await mkdir(uri.replace('file://', ''), { recursive: true });
    };
    runtime.files!.writeAsStringAsync = async (uri: string, value: string) => {
      const path = uri.replace('file://', '');
      await writeFile(path, value);
    };
    runtime.files!.readAsStringAsync = async (uri: string) => readFile(uri.replace('file://', ''), 'utf8');
    runtime.files!.getInfoAsync = async (uri: string) => {
      try {
        await readFile(uri.replace('file://', ''));
        return { exists: true };
      } catch {
        return { exists: false };
      }
    };
    setFileTransferRuntimeForTests(runtime);
    const storage = await seed('owner-a', 'alpha');
    const created = await createPersonalBackup({ storage, compression: 'none', includeScore: false });
    const saved = await writePersonalBackupCreateArtifact(created.filename, created.fileText, 'owner-a');
    assert.ok(saved);
    const recovered = await readRecoverablePersonalBackup('owner-a');
    assert.equal(recovered?.fileText, created.fileText);
    await rm(root, { recursive: true, force: true });
  });

  it('M2 keeps the previous copy when current cannot be read and the rewrite is truncated', async () => {
    const storage = await seed('A', 'alpha');
    const disk = new Map<string, string>();
    const runtime = diskRuntime(disk);
    setFileTransferRuntimeForTests(runtime);
    const first = await createAndOfferPersonalBackup({
      storage,
      includeScore: false,
      requireArtifact: true,
    });
    assert.equal(first.create, 'ok');
    const read = runtime.files!.readAsStringAsync!;
    const write = runtime.files!.writeAsStringAsync!;
    runtime.files!.readAsStringAsync = async (uri, options) => {
      if (uri.endsWith('/current.anychess')) throw new Error('transient');
      return read(uri, options);
    };
    runtime.files!.writeAsStringAsync = async (uri, value, options) => {
      if (uri.endsWith('/current.anychess')) {
        disk.set(uri, '{');
        throw new Error('ENOSPC');
      }
      return write(uri, value, options);
    };
    await storage.setItem(
      StorageKeys.repertoires.key,
      (await storage.getItem(StorageKeys.repertoires.key))!.replaceAll('alpha', 'beta'),
    );
    const second = await createAndOfferPersonalBackup({
      storage,
      includeScore: false,
      requireArtifact: true,
    });
    assert.notEqual(second.create, 'ok');
    setFileTransferRuntimeForTests(diskRuntime(disk));
    const recovered = await readRecoverablePersonalBackup('A');
    assert.equal(recovered?.fileText, first.fileText);
  });

  it('M3 returns the validated bytes and refuses a removed scope digest', async () => {
    const storage = await seed('A', 'alpha');
    const created = await createPersonalBackup({ storage, compression: 'none', includeScore: false });
    const other = await seed('B', 'beta');
    const foreign = await createPersonalBackup({ storage: other, compression: 'none', includeScore: false });
    const rewritten = created.fileText.replace('"ownerId":"A"', '"ownerId":"B"');
    const stripped = rewritten.replace(/,?"scopeDigest":"[^"]+"/, '');
    assert.equal((await decodeAndValidateBackup(rewritten)).ok, false);
    assert.equal((await decodeAndValidateBackup(stripped)).ok, false);
    const disk = new Map<string, string>();
    const runtime = diskRuntime(disk);
    let reads = 0;
    runtime.files!.getInfoAsync = async (uri) => ({
      exists: uri.endsWith('anychess-last-create.anychess') || disk.has(uri),
    });
    runtime.files!.readAsStringAsync = async (uri) => {
      if (uri.endsWith('anychess-last-create.anychess')) {
        reads += 1;
        return reads === 1 ? created.fileText : foreign.fileText;
      }
      return disk.get(uri) ?? '';
    };
    runtime.files!.writeAsStringAsync = async (uri, value) => {
      disk.set(uri, value);
    };
    setFileTransferRuntimeForTests(runtime);
    const recovered = await recoverAndOfferPersonalBackup({ storage, ownerId: 'A' });
    assert.equal(recovered.fileText, created.fileText);
    const saved = [...disk.entries()].find(([uri]) => uri.startsWith('content://'));
    if (saved) assert.equal(saved[1], created.fileText);
  });

  it('M4 finishes transfer when metadata writes hang and later reads are blocked', async () => {
    const storage = await seed('A', 'alpha');
    const disk = new Map<string, string>();
    setFileTransferRuntimeForTests(diskRuntime(disk));
    let metadataStarted = false;
    const originalSet = storage.setItem.bind(storage);
    const originalGet = storage.getItem.bind(storage);
    storage.setItem = async (key, value) => {
      if (key.includes('lastExport')) {
        metadataStarted = true;
        await new Promise(() => undefined);
      }
      return originalSet(key, value);
    };
    storage.getItem = async (key) => {
      if (metadataStarted) await new Promise(() => undefined);
      return originalGet(key);
    };
    const flow = await Promise.race([
      createAndOfferPersonalBackup({
        storage,
        includeScore: false,
        requireArtifact: true,
        metadataTimeoutMs: 20,
      }),
      new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), 500)),
    ]);
    assert.notEqual(flow, 'pending');
    if (flow === 'pending') return;
    assert.equal(flow.create, 'ok');
    assert.equal(flow.export, 'saved');
  });

  it('M7 does not leave the new owner readable when the session transition fails', async () => {
    const raw = new MemoryKeyValueStorage();
    const storage = new AsyncKeyValueStorage(raw);
    await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'A');
    const write = raw.setItem.bind(raw);
    raw.setItem = async (key, value) => {
      if (key === CLOUD_SESSION_EPOCH_KEY) throw new Error('SQLITE_FULL');
      return write(key, value);
    };
    await assert.rejects(() => storage.setItem(CLOUD_ACTIVE_USER_KEY, 'B'));
    assert.equal(await raw.getItem(CLOUD_ACTIVE_USER_KEY), 'A');
  });

  it('M8 keeps a hung inventory from consuming the file probe budget', async () => {
    const raw = new MemoryKeyValueStorage();
    const storage = new AsyncKeyValueStorage(raw);
    await storage.setItem(StorageKeys.repertoires.key, noise(2000));
    const read = raw.getItem.bind(raw);
    raw.getItem = async (key) => {
      if (key === StorageKeys.repertoires.key) return new Promise(() => undefined);
      return read(key);
    };
    let probed = false;
    const report = await runPhysicalDiagnostic(raw, {
      deadlineMs: 40,
      probe: async () => {
        probed = true;
        await new Promise((resolve) => setTimeout(resolve, 25));
        return measuredProbe(4)();
      },
    });
    assert.equal(probed, true);
    assert.equal(report.facts.freeBytes, 4);
    assert.equal(report.steps.some((step) => step.phase === 'probe' && step.status === 'ok'), true);
    assert.equal(report.facts.inventoryComplete, false);
  });

  it('m1 reports verified logical UTF-8 bytes', async () => {
    const raw = new MemoryKeyValueStorage();
    const storage = new AsyncKeyValueStorage(raw);
    const document = 'a'.repeat(100000);
    await storage.setItem(StorageKeys.repertoires.key, document);
    const report = await runPhysicalDiagnostic(raw, {
      probe: measuredProbe(),
    });
    assert.equal(report.facts.logicalDocumentBytes, utf8ByteLength(document));
  });

  it('M5 diagnostic does not call a null or missing inventory complete', async () => {
    const raw = new MemoryKeyValueStorage();
    const storage = new AsyncKeyValueStorage(raw);
    await storage.setItem(StorageKeys.repertoires.key, noise(2000));
    const read = raw.getItem.bind(raw);
    raw.getItem = async (key) => (key === StorageKeys.repertoires.key ? null : read(key));
    const nullReport = await runPhysicalDiagnostic(raw, {
      probe: measuredProbe(),
    });
    assert.equal(nullReport.facts.inventoryComplete, false);
    assert.equal(nullReport.facts.unreferencedCandidateCount, null);
  });

  it('M9 rejects empty, null, and object content identifiers', () => {
    for (const ids of [[''], [null], [{}]]) {
      const result = compareOverlayContent({
        versionBefore: 32,
        versionAfter: 33,
        contentIdsBefore: ids,
        contentIdsAfter: ids,
      });
      assert.equal(result.ok, false);
    }
  });

  it('M8 diagnostic remains reachable before startup finishes', () => {
    const layout = readFileSync(join(mobileRoot, 'app/_layout.tsx'), 'utf8');
    const bridge = layout.slice(layout.indexOf('anychess-boot-bridge') - 400, layout.indexOf('anychess-boot-bridge') + 200);
    assert.match(bridge, /PhysicalDiagnosticPanel/);
  });
});
