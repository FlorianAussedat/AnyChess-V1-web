/**
 * Deep validation of repertoire body sharding: volume, migration, crash/quota
 * resistance, sync keys, and import/duplicate honesty.
 *
 * These tests use an Android-like limited KV backend (per-value + global budgets)
 * and in-memory storage. They are NOT device APK runs — see the validation report.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { performance } from 'node:perf_hooks';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { AsyncKeyValueStorage } from '../../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import {
  listExtendedSyncableStorageKeys,
  isExtendedSyncableStorageKey,
} from '../../cloud/syncableKeys.ts';
import { mergeDocumentPayload } from '../../cloud/mergeDocuments.ts';
import { CloudOperationError } from '../../cloud/diagnostics.ts';
import { AsyncStorageRepertoireStorage } from '../storage/AsyncStorageRepertoireStorage.ts';
import {
  approxRepertoireJsonBytes,
  hydrateRepertoireBodiesDetailed,
  indexSnapshotLooksExternalized,
  listRepertoireBodyKeys,
  orphanRepertoireBodyKeys,
  projectRepertoireForStorage,
  purgeOrphanRepertoireBodyShards,
  repertoireBodyKey,
  REPERTOIRE_SOFT_MAX_INLINE_BYTES,
  shouldExternalizeRepertoireBodies,
  writeRepertoireBodyShards,
} from '../storage/repertoireBodyShards.ts';
import {
  emptyRepertoireStore,
  type RepertoireStoreSnapshot,
  type StoredPgnFile,
} from '../storage/types.ts';
import { RepertoireService } from '../RepertoireService.ts';
import {
  planOpeningPgnImport,
  selectLinesForImport,
} from '../planOpeningPgnImport.ts';

/** Android-like backend: global SQLITE budget + per-row CursorWindow limit. */
class LimitedRows {
  values = new Map<string, string>();
  limit: number;
  maxValue: number;
  failKeys = new Set<string>();
  failNextN = 0;
  writes = 0;
  constructor(limit = 24 * 1024 * 1024, maxValue = 2 * 1024 * 1024) {
    this.limit = limit;
    this.maxValue = maxValue;
  }
  size() {
    return [...this.values.values()].reduce((n, v) => n + Buffer.byteLength(v), 0);
  }
  async getItem(k: string) {
    const v = this.values.get(k) ?? null;
    if (v && Buffer.byteLength(v) > this.maxValue) throw new Error('CursorWindow');
    return v;
  }
  async setItem(k: string, v: string) {
    this.writes += 1;
    if (this.failKeys.has(k) || this.failNextN-- > 0) {
      throw new Error('SQLITE_FULL PRIVATE');
    }
    if (Buffer.byteLength(v) > this.maxValue) throw new Error('Row too big');
    const next =
      this.size() -
      Buffer.byteLength(this.values.get(k) ?? '') +
      Buffer.byteLength(v);
    if (next > this.limit) throw new Error('SQLITE_FULL PRIVATE');
    this.values.set(k, v);
  }
  async removeItem(k: string) {
    this.values.delete(k);
  }
  async getAllKeys() {
    return [...this.values.keys()];
  }
}

const RICH_PGN = `[Event "Dragon accéléré"]
[White "W"]
[Black "B"]
[Annotator "AnyChess"]

1. e4 {[%cal Ge2e4]} c5 2. Nf3 $1 {[%csl Gf3] good} d6
(2... Nc6 3. d4 cxd4 4. Nxd4 g6 {accéléré})
3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 g6
(5... a6 6. Be3 e5 7. Nb3 Be6)
6. Be3 Bg7 7. f3 O-O 8. Qd2 Nc6 *
`;

function summaryOk() {
  return {
    gameCount: 1,
    positionCount: 8,
    branchCount: 2,
    parseSucceeded: true,
    errors: [] as [],
    warnings: [] as [],
  };
}

function buildSnapshot(opts: {
  fileCount: number;
  pad?: number;
  richEvery?: number;
  nestedFolders?: boolean;
}): RepertoireStoreSnapshot {
  const folders = [
    {
      id: 'folder_dragon',
      name: 'Dragon accéléré - Ozda',
      side: 'black' as const,
      parentId: null as string | null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      sortIndex: 0,
    },
  ];
  if (opts.nestedFolders) {
    folders.push({
      id: 'folder_maroczy',
      name: 'Variante Maroczy',
      side: 'black',
      parentId: 'folder_dragon',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      sortIndex: 0,
    });
  }
  const pad = opts.pad ?? 40;
  const richEvery = opts.richEvery ?? 0;
  const files: StoredPgnFile[] = [];
  for (let i = 0; i < opts.fileCount; i++) {
    const folderId =
      opts.nestedFolders && i % 5 === 0 ? 'folder_maroczy' : 'folder_dragon';
    const rich = richEvery > 0 && i % richEvery === 0;
    const comment = `{${'x'.repeat(pad)}}`;
    files.push({
      id: `pgn_${i}`,
      folderId,
      filename: `line-${i}.pgn`,
      displayName: `Ligne ${i}`,
      importedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      pgnText: rich
        ? RICH_PGN.replace('Dragon accéléré', `Dragon ${i}`)
        : `[Event "L${i}"]\n1. e4 ${comment} c5 2. Nf3 d6 *`,
      summary: summaryOk(),
      enabled: true,
      priority: i % 17 === 0,
      sortIndex: i,
    });
  }
  return { version: 2, folders, files };
}

async function kvStats(storage: {
  getAllKeys?: () => Promise<readonly string[]>;
  getItem: (k: string) => Promise<string | null>;
}) {
  const keys = storage.getAllKeys ? [...(await storage.getAllKeys())] : [];
  let bytes = 0;
  let bodyKeys = 0;
  let maxKey = 0;
  for (const key of keys) {
    const v = await storage.getItem(key);
    const n = v ? Buffer.byteLength(v) : 0;
    bytes += n;
    maxKey = Math.max(maxKey, n);
    if (key.startsWith('anychess.repertoire.body.')) bodyKeys += 1;
  }
  return { keyCount: keys.length, bytes, bodyKeys, maxKey };
}

describe('shard write order & interruption resistance', () => {
  it('does not stub the index when a body shard write fails', async () => {
    const mem = new MemoryKeyValueStorage();
    const boomId = 'pgn_new_boom';
    const boomKey = repertoireBodyKey(boomId);
    const originalUpdate = mem.updateItem.bind(mem);
    mem.updateItem = async (key, update) => {
      if (key === boomKey) throw new Error('SQLITE_FULL PRIVATE');
      return originalUpdate(key, update);
    };
    const storage = new AsyncStorageRepertoireStorage(mem);
    const snap = buildSnapshot({ fileCount: 200, pad: 10000 });
    assert.ok(shouldExternalizeRepertoireBodies(snap));

    // First save succeeds (externalize).
    await storage.save(snap);
    const afterOk = await kvStats(mem);
    assert.ok(afterOk.bodyKeys > 0);
    const index1 = JSON.parse((await mem.getItem(StorageKeys.repertoires.key))!);
    assert.equal(index1.files[0].pgnText, '');

    const next: RepertoireStoreSnapshot = {
      ...snap,
      files: [
        ...snap.files,
        {
          id: boomId,
          folderId: 'folder_dragon',
          filename: 'boom.pgn',
          importedAt: '2026-02-01T00:00:00.000Z',
          pgnText: '1. e4 e5 2. Nf3 Nc6 *',
          summary: summaryOk(),
          enabled: true,
        },
      ],
    };
    await assert.rejects(() => storage.save(next));

    // Previous index still present and still references original ids only.
    const index2 = JSON.parse((await mem.getItem(StorageKeys.repertoires.key))!);
    assert.equal(index2.files.length, snap.files.length);
    assert.ok(!index2.files.some((f: { id: string }) => f.id === boomId));
    // Original bodies still hydrate.
    const reloaded = await new AsyncStorageRepertoireStorage(mem).load();
    assert.equal(reloaded.files.length, snap.files.length);
    assert.ok((reloaded.files[0]!.pgnText ?? '').length > 0);
  });

  it('keeps previous index when index write fails after bodies', async () => {
    const mem = new MemoryKeyValueStorage();
    const storage = new AsyncStorageRepertoireStorage(mem);
    const snap = buildSnapshot({ fileCount: 150, pad: 10000 });
    assert.ok(shouldExternalizeRepertoireBodies(snap));
    await storage.save(snap);
    const before = await mem.getItem(StorageKeys.repertoires.key);
    assert.ok(before);

    const failing: typeof mem & { updateItem: NonNullable<typeof mem.updateItem> } = mem as never;
    const originalUpdate = failing.updateItem.bind(failing);
    let blocked = false;
    failing.updateItem = async (key, update) => {
      if (key === StorageKeys.repertoires.key && blocked) {
        throw new CloudOperationError('local_quota', 'storage.update', 'local');
      }
      return originalUpdate(key, update);
    };

    blocked = true;
    const grown: RepertoireStoreSnapshot = {
      ...snap,
      files: [
        ...snap.files,
        {
          id: 'pgn_extra',
          folderId: 'folder_dragon',
          filename: 'extra.pgn',
          importedAt: '2026-03-01T00:00:00.000Z',
          pgnText: '1. d4 d5 *',
          summary: summaryOk(),
          enabled: true,
        },
      ],
    };
    await assert.rejects(() => storage.save(grown));
    assert.equal(await mem.getItem(StorageKeys.repertoires.key), before);

    // Extra body may exist as orphan; must not be in index.
    const index = JSON.parse(before!);
    assert.ok(!index.files.some((f: { id: string }) => f.id === 'pgn_extra'));
    const orphans = orphanRepertoireBodyKeys(await listRepertoireBodyKeys(mem), index);
    assert.ok(orphans.includes(repertoireBodyKey('pgn_extra')));
  });

  it('purges orphans only after a successful index write', async () => {
    const mem = new MemoryKeyValueStorage();
    await mem.setItem(
      repertoireBodyKey('ghost'),
      JSON.stringify({ version: 1, pgnText: '1. a3 *', updatedAt: '2026-01-01T00:00:00.000Z' }),
    );
    const storage = new AsyncStorageRepertoireStorage(mem);
    const snap = buildSnapshot({ fileCount: 200, pad: 10000 });
    assert.ok(shouldExternalizeRepertoireBodies(snap));
    await storage.save(snap);
    const keys = await listRepertoireBodyKeys(mem);
    assert.ok(!keys.includes(repertoireBodyKey('ghost')));
    assert.ok(keys.every((k) => !k.includes('ghost')));
  });

  it('never deletes a body still referenced by the index', async () => {
    const mem = new MemoryKeyValueStorage();
    const snap = buildSnapshot({ fileCount: 40, pad: 5000 });
    const { index, bodies } = projectRepertoireForStorage(snap, true);
    await writeRepertoireBodyShards(mem, bodies);
    await mem.setItem(StorageKeys.repertoires.key, JSON.stringify(index));
    const before = await listRepertoireBodyKeys(mem);
    const removed = await purgeOrphanRepertoireBodyShards(mem, index);
    assert.equal(removed.removed.length, 0);
    assert.deepEqual(await listRepertoireBodyKeys(mem), before);
  });
});

describe('migration from Preview 0.0.8 inline format', () => {
  it('migrates inline → shards idempotently and preserves ids / folders / PGN', async () => {
    const mem = new MemoryKeyValueStorage();
    // Simulate Preview inline document (no body keys).
    const inline = buildSnapshot({
      fileCount: 250,
      pad: 8000,
      richEvery: 10,
      nestedFolders: true,
    });
    assert.ok(approxRepertoireJsonBytes(inline) >= REPERTOIRE_SOFT_MAX_INLINE_BYTES);
    await mem.setItem(StorageKeys.repertoires.key, JSON.stringify(inline));
    assert.equal((await listRepertoireBodyKeys(mem)).length, 0);

    const a = new AsyncStorageRepertoireStorage(mem);
    const t0 = performance.now();
    const loaded = await a.load();
    const loadMs = performance.now() - t0;
    assert.equal(loaded.files.length, 250);
    assert.equal(loaded.folders.length, 2);
    assert.deepEqual(
      loaded.files.map((f) => f.id),
      inline.files.map((f) => f.id),
    );
    assert.ok(loaded.files.some((f) => f.pgnText.includes('%cal')));
    assert.ok(loaded.files.some((f) => f.priority === true));

    // Force persist (load may not rewrite if hierarchy unchanged — save explicitly).
    const t1 = performance.now();
    await a.save(loaded);
    const saveMs = performance.now() - t1;
    const stats = await kvStats(mem);
    assert.ok(stats.bodyKeys > 0, 'migration must create body shards');
    const rawIndex = JSON.parse((await mem.getItem(StorageKeys.repertoires.key))!);
    assert.ok(indexSnapshotLooksExternalized(rawIndex));

    // Two consecutive restarts.
    const b = new AsyncStorageRepertoireStorage(mem);
    const again = await b.load();
    const c = new AsyncStorageRepertoireStorage(mem);
    const third = await c.load();
    assert.equal(again.files.length, 250);
    assert.equal(third.files.length, 250);
    assert.deepEqual(
      again.files.map((f) => f.id),
      third.files.map((f) => f.id),
    );
    assert.equal(again.files[0]!.pgnText, third.files[0]!.pgnText);

    // Idempotent: body key count stable after another save.
    const bodiesBefore = (await listRepertoireBodyKeys(mem)).length;
    await c.save(third);
    const bodiesAfter = (await listRepertoireBodyKeys(mem)).length;
    assert.equal(bodiesAfter, bodiesBefore);

    // Side stores untouched (mastery/stats/enrichment keys absent remain absent).
    assert.equal(await mem.getItem(StorageKeys.openingLineMastery.key), null);
    assert.equal(await mem.getItem(StorageKeys.openingEnrichments.key), null);

    console.log(
      'MIGRATION_METRICS',
      JSON.stringify({
        loadMs: Math.round(loadMs),
        saveMs: Math.round(saveMs),
        ...stats,
        hydratedBytes: approxRepertoireJsonBytes(loaded),
      }),
    );
  });
});

describe('volumetry (simulated Android budgets)', () => {
  async function volumeCase(fileCount: number, pad: number, label: string) {
    const raw = new LimitedRows(48 * 1024 * 1024, 2 * 1024 * 1024);
    const kv = new AsyncKeyValueStorage(raw);
    const storage = new AsyncStorageRepertoireStorage(kv);
    const snap = buildSnapshot({ fileCount, pad, richEvery: 25, nestedFolders: true });
    const hydratedBytes = approxRepertoireJsonBytes(snap);
    const t0 = performance.now();
    await storage.save(snap);
    const saveMs = performance.now() - t0;
    const stats = await kvStats(raw);
    const t1 = performance.now();
    const loaded = await new AsyncStorageRepertoireStorage(kv).load();
    const loadMs = performance.now() - t1;
    assert.equal(loaded.files.length, fileCount);
    assert.ok((loaded.files[0]!.pgnText ?? '').length > 0);
    const indexBytes = Buffer.byteLength(
      (await raw.getItem(StorageKeys.repertoires.key)) ?? '',
    );
    assert.ok(
      indexBytes < raw.maxValue,
      `${label}: index ${indexBytes} must stay under CursorWindow ${raw.maxValue}`,
    );
    assert.ok(stats.maxKey <= raw.maxValue, `${label}: max key ${stats.maxKey}`);
    console.log(
      'VOLUME_METRICS',
      JSON.stringify({
        label,
        fileCount,
        hydratedBytes,
        saveMs: Math.round(saveMs),
        loadMs: Math.round(loadMs),
        indexBytes,
        totalBytes: stats.bytes,
        bodyKeys: stats.bodyKeys,
        keyCount: stats.keyCount,
        maxKey: stats.maxKey,
        backendWrites: raw.writes,
      }),
    );
    return { stats, saveMs, loadMs, indexBytes, hydratedBytes };
  }

  it('handles 1006 existing lines + import of 33 new lines', async () => {
    const raw = new LimitedRows(48 * 1024 * 1024);
    const kv = new AsyncKeyValueStorage(raw);
    const storage = new AsyncStorageRepertoireStorage(kv);
    await storage.save(
      buildSnapshot({ fileCount: 1006, pad: 1200, nestedFolders: true, richEvery: 40 }),
    );
    const svc = new RepertoireService(storage);
    await svc.ensureLoaded();
    assert.equal(svc.getAllFiles().length, 1006);
    assert.ok(
      (await listRepertoireBodyKeys(kv)).length > 0,
      '1006-line library should soft-shard',
    );
    const folder = await svc.createFolder('Ita', 'white');
    const openers = ['e4', 'd4', 'c4'] as const;
    const replies = [
      'e5', 'c5', 'e6', 'c6', 'd5', 'd6', 'Nf6', 'g6', 'b6', 'Nc6', 'a6',
    ] as const;
    const batch = Array.from({ length: 33 }, (_, i) => ({
      filename: `ita-${i}.pgn`,
      pgnText: `[Event "Ita ${i}"]\n\n1. ${openers[Math.floor(i / 11)]!} ${replies[i % 11]!} *`,
      displayName: `Ita ${i}`,
    }));
    const t0 = performance.now();
    const result = await svc.importOpeningLinesBatch(folder.id, batch);
    const importMs = performance.now() - t0;
    assert.equal(result.imported.length, 33);
    assert.equal(result.failed, 0);
    assert.equal(svc.getFilesInSubtree(folder.id).length, 33);
    assert.equal(svc.getAllFiles().length, 1039);
    // Restart
    const again = new RepertoireService(new AsyncStorageRepertoireStorage(kv));
    await again.ensureLoaded();
    assert.equal(again.getAllFiles().length, 1039);
    assert.ok(again.getFolders('manual').some((f) => f.name === 'Ita'));
    const stats = await kvStats(raw);
    console.log(
      'VOLUME_METRICS',
      JSON.stringify({
        label: '1006+33',
        importMs: Math.round(importMs),
        ...stats,
      }),
    );
  });

  it('handles 5000 lines under Android-like budgets', async () => {
    await volumeCase(5000, 30, '5000');
  });

  it('handles 10000 lines under Android-like budgets', async () => {
    await volumeCase(10000, 20, '10000');
  });

  it('handles rich annotated nested PGN samples', async () => {
    await volumeCase(400, 100, 'rich-400');
  });
});

describe('sync compatibility of body shards', () => {
  it('lists body keys as extended syncable and merges LWW envelopes', async () => {
    const mem = new MemoryKeyValueStorage();
    const storage = new AsyncStorageRepertoireStorage(mem);
    await storage.load();
    const large = buildSnapshot({ fileCount: 200, pad: 10000 });
    assert.ok(shouldExternalizeRepertoireBodies(large));
    await storage.save(large);
    const keys = await listExtendedSyncableStorageKeys(mem);
    const bodyKeys = keys.filter((k) => k.startsWith('anychess.repertoire.body.'));
    assert.ok(bodyKeys.length > 0);
    assert.ok(bodyKeys.every(isExtendedSyncableStorageKey));

    const key = bodyKeys[0]!;
    const older = await mem.getItem(key);
    const newer = JSON.stringify({
      version: 1,
      pgnText: '1. e4 e5 2. Nf3 *',
      updatedAt: '2027-01-01T00:00:00.000Z',
    });
    const merged = mergeDocumentPayload(key, older, newer);
    assert.ok(merged?.includes('1. e4 e5'));
  });

  it('offline save then reload preserves shards without cloud', async () => {
    const mem = new MemoryKeyValueStorage();
    const storage = new AsyncStorageRepertoireStorage(mem);
    await storage.save(buildSnapshot({ fileCount: 200, pad: 10000 }));
    const mid = await storage.load();
    mid.folders.push({
      id: 'folder_offline',
      name: 'Offline',
      side: 'white',
      createdAt: '2026-04-01T00:00:00.000Z',
      updatedAt: '2026-04-01T00:00:00.000Z',
    });
    await storage.save(mid);
    const again = await new AsyncStorageRepertoireStorage(mem).load();
    assert.ok(again.folders.some((f) => f.name === 'Offline'));
    assert.equal(again.files.length, 200);
    assert.ok((await listRepertoireBodyKeys(mem)).length > 0);
  });
});

describe('import / duplicates honesty (shard path)', () => {
  it('records exactly 33 distinct lines and hides duplicate UI when count is 0', async () => {
    const mem = new MemoryKeyValueStorage();
    const svc = new RepertoireService(new AsyncStorageRepertoireStorage(mem));
    await svc.ensureLoaded();
    // Seed a large library so later saves externalize.
    const storage = new AsyncStorageRepertoireStorage(mem);
    await storage.save(buildSnapshot({ fileCount: 200, pad: 8000 }));
    const svc2 = new RepertoireService(storage);
    await svc2.ensureLoaded();
    const folder = await svc2.createFolder('Ita', 'white');

    const openers = ['e4', 'd4', 'c4'] as const;
    const replies = [
      'e5', 'c5', 'e6', 'c6', 'd5', 'd6', 'Nf6', 'g6', 'b6', 'Nc6', 'a6',
    ] as const;
    const games = [0, 1, 2].map((g) => {
      const lines = replies
        .map((black, i) => `[Event "G${g}-${i}"]\n\n1. ${openers[g]!} ${black} *`)
        .join('\n\n');
      return lines;
    });
    // 3 games × 11 = 33 distinct lines as separate games in one paste.
    const pgnText = games.join('\n\n');
    const plan = planOpeningPgnImport({
      pgnText,
      side: 'white',
      existingFiles: svc2.getAllFiles(),
      destinationFolderId: folder.id,
    });
    assert.equal(plan.gamesDetected, 33);
    assert.equal(plan.linesDetected, 33);
    assert.equal(plan.duplicateCount, 0);
    const lines = selectLinesForImport(plan, 'skip')!;
    assert.equal(lines.length, 33);
    const result = await svc2.importOpeningLinesBatch(
      folder.id,
      lines.map((l, i) => ({
        filename: `ita-${i}.pgn`,
        pgnText: l.pgnText,
        displayName: l.suggestedName,
      })),
    );
    assert.equal(result.imported.length, 33);
    assert.equal(svc2.getFilesInSubtree(folder.id).length, 33);

    // Retry skip → 0 new; import-despite → 33 candidates again.
    const plan2 = planOpeningPgnImport({
      pgnText,
      side: 'white',
      existingFiles: svc2.getAllFiles(),
      destinationFolderId: folder.id,
    });
    assert.equal(selectLinesForImport(plan2, 'skip')?.length ?? 0, 0);
    assert.equal(selectLinesForImport(plan2, 'import')?.length, 33);
  });

  it('shared trunks are not false duplicates; in-batch exact dups are', () => {
    const trunks = `
[Event "A"]
1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 *

[Event "B"]
1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 *
`.trim();
    const plan = planOpeningPgnImport({
      pgnText: trunks,
      side: 'white',
      existingFiles: [],
    });
    assert.equal(plan.duplicateCount, 0);

    const dups = `
[Event "A"]
1. e4 e5 2. Nf3 *

[Event "B"]
1. e4 e5 2. Nf3 *
`.trim();
    const planDup = planOpeningPgnImport({
      pgnText: dups,
      side: 'white',
      existingFiles: [],
    });
    assert.ok(planDup.duplicateCount >= 1);
    assert.ok(
      (selectLinesForImport(planDup, 'skip')?.length ?? 0) <
        (selectLinesForImport(planDup, 'import')?.length ?? 0),
    );
  });

  it('failed import then retry does not leave ghost lines', async () => {
    const failStorage = {
      failNext: false,
      snap: emptyRepertoireStore(),
      async load() {
        return structuredClone(this.snap);
      },
      async save(next: RepertoireStoreSnapshot) {
        if (this.failNext) {
          this.failNext = false;
          throw new CloudOperationError('local_quota', 'storage.update', 'local');
        }
        this.snap = structuredClone(next);
      },
      async clear() {
        this.snap = emptyRepertoireStore();
      },
    };
    const svc = new RepertoireService(failStorage);
    await svc.ensureLoaded();
    const folder = await svc.createFolder('Ita', 'white');
    failStorage.failNext = true;
    await assert.rejects(() =>
      svc.importOpeningLinesBatch(folder.id, [
        { filename: 'a.pgn', pgnText: '[Event "A"]\n\n1. e4 e5 *' },
        { filename: 'b.pgn', pgnText: '[Event "B"]\n\n1. d4 d5 *' },
      ]),
    );
    assert.equal(svc.getFilesInSubtree(folder.id).length, 0);
    const ok = await svc.importOpeningLinesBatch(folder.id, [
      { filename: 'a.pgn', pgnText: '[Event "A"]\n\n1. e4 e5 *' },
      { filename: 'b.pgn', pgnText: '[Event "B"]\n\n1. d4 d5 *' },
    ]);
    assert.equal(ok.imported.length, 2);
    assert.equal(svc.getFilesInSubtree(folder.id).length, 2);
  });
});

describe('hydrate reports missing bodies without deleting index', () => {
  it('keeps stub metadata when a body key is absent', async () => {
    const mem = new MemoryKeyValueStorage();
    const snap = buildSnapshot({ fileCount: 5, pad: 10 });
    const { index, bodies } = projectRepertoireForStorage(snap, true);
    await writeRepertoireBodyShards(mem, bodies.slice(1)); // skip first body
    const detailed = await hydrateRepertoireBodiesDetailed(mem, index);
    assert.deepEqual(detailed.missingBodyFileIds, [snap.files[0]!.id]);
    assert.equal(detailed.snapshot.files[0]!.pgnText, '');
    assert.ok(detailed.snapshot.files[1]!.pgnText.length > 0);
  });
});
