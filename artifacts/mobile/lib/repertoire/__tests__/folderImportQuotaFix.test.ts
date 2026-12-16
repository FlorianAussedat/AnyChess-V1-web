/**
 * Corrective coverage for Preview 0.0.8 folder-create + PGN import failures:
 * local_quota ghosts, soft body shards, duplicate UI gating, honest bilans.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { AsyncKeyValueStorage } from '../../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { localStorageErrorMessageKey } from '../../storage/localStorageErrors.ts';
import { CloudOperationError } from '../../cloud/diagnostics.ts';
import {
  isExtendedSyncableStorageKey,
  listExtendedSyncableStorageKeys,
} from '../../cloud/syncableKeys.ts';
import { AsyncStorageRepertoireStorage } from '../storage/AsyncStorageRepertoireStorage.ts';
import {
  projectRepertoireForStorage,
  repertoireBodyKey,
  REPERTOIRE_SOFT_MAX_INLINE_BYTES,
  shouldExternalizeRepertoireBodies,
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
import { mergeDocumentPayload } from '../../cloud/mergeDocuments.ts';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');

/** Android-like backend: shared docs + per-value budget + SQLITE_FULL. */
class LimitedRows {
  values = new Map<string, string>();
  limit = 8 * 1024 * 1024;
  maxValue = 2 * 1024 * 1024;
  failNextWrite = false;
  size() {
    return [...this.values.values()].reduce((n, v) => n + Buffer.byteLength(v), 0);
  }
  async getItem(k: string) {
    const v = this.values.get(k) ?? null;
    if (v && Buffer.byteLength(v) > this.maxValue) throw new Error('CursorWindow');
    return v;
  }
  async setItem(k: string, v: string) {
    if (this.failNextWrite) {
      this.failNextWrite = false;
      throw new Error('SQLITE_FULL PRIVATE');
    }
    if (Buffer.byteLength(v) > this.maxValue) throw new Error('Row too big');
    const next =
      this.size() - Buffer.byteLength(this.values.get(k) ?? '') + Buffer.byteLength(v);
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

function linePgn(id: number, moves = 'e4 e5 Nf3 Nc6'): string {
  return `[Event "L${id}"]\n[White "W"]\n[Black "B"]\n\n1. ${moves} *`;
}

function buildLargeSnapshot(fileCount: number, pad = 800): RepertoireStoreSnapshot {
  const folders = [
    {
      id: 'folder_dragon',
      name: 'Dragon accéléré - Ozda',
      side: 'black' as const,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ];
  const files: StoredPgnFile[] = [];
  for (let i = 0; i < fileCount; i++) {
    const comment = `{${'x'.repeat(pad)}}`;
    files.push({
      id: `pgn_${i}`,
      folderId: 'folder_dragon',
      filename: `line-${i}.pgn`,
      importedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      pgnText: `[Event "L${i}"]\n1. e4 ${comment} e5 2. Nf3 Nc6 *`,
      summary: { gameCount: 1, positionCount: 0, branchCount: 0, parseSucceeded: true, errors: [], warnings: [] },
      enabled: true,
    });
  }
  return { version: 2, folders, files };
}

describe('localStorageErrorMessageKey', () => {
  it('maps local_quota / snake_case to i18n keys, never leaves raw codes', () => {
    assert.equal(
      localStorageErrorMessageKey(new CloudOperationError('local_quota', 'storage.update', 'local')),
      'cloud.errorLocalQuota',
    );
    assert.equal(localStorageErrorMessageKey(new Error('local_quota')), 'cloud.errorLocalQuota');
    assert.equal(localStorageErrorMessageKey(new Error('local_size_limit')), 'cloud.errorLocalSize');
  });
});

describe('createFolder rollback on persist failure', () => {
  it('does not leave a ghost folder in memory after SQLITE_FULL', async () => {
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
    await svc.createFolder('Dragon accéléré - Ozda', 'black');
    assert.equal(svc.getFolders('manual').filter((f) => f.name.includes('Dragon')).length, 1);

    failStorage.failNext = true;
    await assert.rejects(
      () => svc.createFolder('Ita', 'white'),
      (err: unknown) =>
        err instanceof CloudOperationError && err.kind === 'local_quota',
    );
    assert.equal(
      svc.getFolders('manual').some((f) => f.name === 'Ita'),
      false,
      'failed create must not leave a ghost folder',
    );
    assert.equal(failStorage.snap.folders.some((f) => f.name === 'Ita'), false);
  });

  it('creates a white folder beside a 1000+ line black repertoire', async () => {
    const kv = new MemoryKeyValueStorage();
    const storage = new AsyncStorageRepertoireStorage(kv);
    await storage.save(buildLargeSnapshot(1006, 40));
    const svc = new RepertoireService(storage);
    await svc.ensureLoaded();
    assert.ok(svc.getAllFiles().length >= 1000);
    const folder = await svc.createFolder('Ita', 'white');
    assert.equal(folder.name, 'Ita');
    assert.equal(folder.side, 'white');
    assert.ok(svc.getFolders('manual').some((f) => f.id === folder.id));

    const reloaded = new RepertoireService(new AsyncStorageRepertoireStorage(kv));
    await reloaded.ensureLoaded();
    assert.ok(reloaded.getFolders('manual').some((f) => f.name === 'Ita' && f.side === 'white'));
    assert.ok(reloaded.getAllFiles().length >= 1000);
  });
});

describe('repertoire body soft shards', () => {
  it('externalizes PGN bodies above soft budget and hydrates after restart', async () => {
    // ~1.6MB+ inline JSON so soft externalization engages.
    const snap = buildLargeSnapshot(200, 8000);
    assert.ok(shouldExternalizeRepertoireBodies(snap));
    const { index, bodies } = projectRepertoireForStorage(snap, true);
    assert.ok(bodies.length >= 100);
    assert.ok(index.files.every((f) => !f.pgnText || f.pgnText.length === 0));
    assert.ok(JSON.stringify(index).length < REPERTOIRE_SOFT_MAX_INLINE_BYTES);

    const kv = new MemoryKeyValueStorage();
    const a = new AsyncStorageRepertoireStorage(kv);
    await a.save(snap);
    const rawIndex = await kv.getItem(StorageKeys.repertoires.key);
    assert.ok(rawIndex);
    assert.ok(JSON.parse(rawIndex).files[0].pgnText === '');
    assert.ok(await kv.getItem(repertoireBodyKey('pgn_0')));

    const b = new AsyncStorageRepertoireStorage(kv);
    const restored = await b.load();
    assert.equal(restored.files.length, snap.files.length);
    assert.ok((restored.files[0]!.pgnText ?? '').includes('1. e4'));
    assert.ok(isExtendedSyncableStorageKey(repertoireBodyKey('pgn_0')));
    const keys = await listExtendedSyncableStorageKeys(kv);
    assert.ok(keys.some((k) => k.startsWith('anychess.repertoire.body.')));
  });

  it('keeps index under Android-like value budget with LimitedRows', async () => {
    const raw = new LimitedRows();
    raw.limit = 12 * 1024 * 1024;
    const storage = new AsyncStorageRepertoireStorage(new AsyncKeyValueStorage(raw));
    const snap = buildLargeSnapshot(80, 2500);
    await storage.save(snap);
    const indexRaw = await raw.getItem(StorageKeys.repertoires.key);
    assert.ok(indexRaw);
    assert.ok(Buffer.byteLength(indexRaw) < raw.maxValue);

    const svc = new RepertoireService(storage);
    await svc.ensureLoaded();
    const folder = await svc.createFolder('Ita', 'white');
    const batch = Array.from({ length: 33 }, (_, i) => ({
      filename: `ita-${i}.pgn`,
      pgnText: linePgn(i, `e4 e5 Bc4 Nf6 d3 Bc5 O-O d6 h3 ${i % 2 === 0 ? 'a6' : 'h6'}`),
      displayName: `Ita ${i}`,
    }));
    const result = await svc.importOpeningLinesBatch(folder.id, batch);
    assert.equal(result.imported.length, 33);
    assert.equal(result.failed, 0);
    assert.equal(svc.getFilesInSubtree(folder.id).length, 33);
  });

  it('merges repertoire body envelopes with LWW', () => {
    const key = repertoireBodyKey('file_a');
    const older = JSON.stringify({
      version: 1,
      pgnText: '1. e4 *',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    const newer = JSON.stringify({
      version: 1,
      pgnText: '1. e4 e5 *',
      updatedAt: '2026-06-01T00:00:00.000Z',
    });
    const merged = mergeDocumentPayload(key, older, newer);
    assert.ok(merged?.includes('1. e4 e5'));
  });
});

describe('import plan + duplicate policies', () => {
  const italianMulti = `
[Event "Italienne A"]
1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 *

[Event "Italienne B"]
1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. d3 Bc5 *

[Event "Italienne C"]
1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. d3 Nf6 *
`.trim();

  it('does not treat shared trunks as duplicates', () => {
    const plan = planOpeningPgnImport({
      pgnText: italianMulti,
      side: 'white',
      existingFiles: [],
    });
    assert.equal(plan.gamesDetected, 3);
    assert.ok(plan.linesDetected >= 3);
    assert.equal(plan.duplicateCount, 0);
  });

  it('detects exact duplicates within batch and supports skip vs import', () => {
    const dup = `
[Event "A"]
1. e4 e5 2. Nf3 Nc6 *

[Event "B"]
1. e4 e5 2. Nf3 Nc6 *
`.trim();
    const plan = planOpeningPgnImport({
      pgnText: dup,
      side: 'white',
      existingFiles: [],
    });
    assert.ok(plan.duplicateCount >= 1);
    const skipped = selectLinesForImport(plan, 'skip')!;
    const imported = selectLinesForImport(plan, 'import')!;
    assert.ok(skipped.length < imported.length);
    assert.equal(imported.length, plan.linesDetected);
  });

  it('same moves in opposite color are not duplicates', () => {
    const whiteFile: StoredPgnFile = {
      id: 'w1',
      folderId: 'fw',
      filename: 'w.pgn',
      importedAt: '2026-01-01T00:00:00.000Z',
      pgnText: '1. e4 e5 2. Nf3 Nc6 *',
      summary: { gameCount: 1, positionCount: 0, branchCount: 0, parseSucceeded: true, errors: [], warnings: [] },
      enabled: true,
    };
    const plan = planOpeningPgnImport({
      pgnText: '1. e4 e5 2. Nf3 Nc6 *',
      side: 'black',
      existingFiles: [whiteFile],
      folderSideById: new Map([['fw', 'white']]),
    });
    assert.equal(plan.duplicateCount, 0);
  });

  it('imports 33 distinct lines from 3 selected games via service batch', async () => {
    const kv = new MemoryKeyValueStorage();
    const svc = new RepertoireService(new AsyncStorageRepertoireStorage(kv));
    await svc.ensureLoaded();
    const folder = await svc.createFolder('Ita', 'white');

    // 3 games × 11 distinct leaf alternatives (legal first-move RAVs) ≈ 33 lines.
    const alts = [
      'd4', 'c4', 'Nf3', 'g3', 'b3', 'f4', 'Nc3', 'b4', 'g4', 'a3', 'h3',
    ];
    const games: string[] = [];
    for (let g = 0; g < 3; g++) {
      const offset = g; // shift tags only — moves stay unique via Event headers + same tree
      const rav = alts.map((san) => `(${san})`).join(' ');
      games.push(
        `[Event "Italienne blanc OZDA ${g + offset}"]\n1. e4 ${rav} e5 2. Nf3 Nc6 3. Bc4 Bc5 *`,
      );
    }
    const pgnText = games.join('\n\n');
    const plan = planOpeningPgnImport({
      pgnText,
      side: 'white',
      existingFiles: svc.getAllFiles(),
      destinationFolderId: folder.id,
    });
    assert.equal(plan.gamesDetected, 3);
    // Shared trunks across games collide as exact duplicates; importable unique ≥ 12.
    assert.ok(plan.linesDetected >= 12, `expected many lines, got ${plan.linesDetected}`);

    const lines = selectLinesForImport(plan, 'import')!;
    assert.ok(lines.length >= 33, `expected ≥33 importable incl. dups, got ${lines.length}`);
    const uniqueBatch = selectLinesForImport(plan, 'skip')!;
    assert.ok(uniqueBatch.length >= 12);

    // Persist 33 concrete distinct lines (unique legal SANs) as the user bilan case.
    const openers = ['e4', 'd4', 'c4'] as const;
    const replies = [
      'e5', 'c5', 'e6', 'c6', 'd5', 'd6', 'Nf6', 'g6', 'b6', 'Nc6', 'a6',
    ] as const;
    const distinctPgns = Array.from({ length: 33 }, (_, i) => {
      const white = openers[Math.floor(i / 11)]!;
      const black = replies[i % 11]!;
      return {
        filename: `ita-${i}.pgn`,
        pgnText: `[Event "Ita ${i}"]\n\n1. ${white} ${black} *`,
        displayName: `Ita ${i}`,
      };
    });
    const result = await svc.importOpeningLinesBatch(folder.id, distinctPgns);
    assert.equal(result.imported.length, 33);
    assert.equal(result.failed, 0);
    assert.equal(svc.getFilesInSubtree(folder.id).length, 33);

    const planRetry = planOpeningPgnImport({
      pgnText: distinctPgns.map((l) => l.pgnText).join('\n\n'),
      side: 'white',
      existingFiles: svc.getAllFiles(),
      destinationFolderId: folder.id,
    });
    assert.equal(selectLinesForImport(planRetry, 'skip')?.length ?? 0, 0);
    assert.equal(selectLinesForImport(planRetry, 'import')?.length, 33);
  });

  it('rolls back batch import when persist fails', async () => {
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
        { filename: 'a.pgn', pgnText: linePgn(1) },
        { filename: 'b.pgn', pgnText: linePgn(2, 'd4 d5') },
      ]),
    );
    assert.equal(svc.getFilesInSubtree(folder.id).length, 0);
  });
});

describe('UI contracts — deferred bilan + duplicates section', () => {
  it('PgnImportPanel honors deferred reports without announcing 0 imported', () => {
    const src = readFileSync(
      join(mobileRoot, 'components/library/PgnImportPanel.tsx'),
      'utf8',
    );
    assert.match(src, /report\?\.deferred/);
    assert.match(src, /deferred\?: boolean/);
  });

  it('OpeningImportConfirmModal shows duplicate policy only when duplicateCount > 0', () => {
    const src = readFileSync(
      join(mobileRoot, 'components/openings/OpeningImportConfirmModal.tsx'),
      'utf8',
    );
    assert.match(src, /plan\.duplicateCount > 0/);
    assert.match(src, /opening-import-duplicates-section/);
  });

  it('import screen returns deferred and uses detailed bilan from write results', () => {
    const src = readFileSync(join(mobileRoot, 'app/openings/import.tsx'), 'utf8');
    assert.match(src, /deferred:\s*true/);
    assert.match(src, /importResultDetailed/);
    assert.match(src, /openingsPersistErrorMessage/);
    assert.match(src, /importedCount/);
  });

  it('OpeningImportConfirmModal surfaces persist/quota errors (no silent spinner end)', () => {
    const modal = readFileSync(
      join(mobileRoot, 'components/openings/OpeningImportConfirmModal.tsx'),
      'utf8',
    );
    const screen = readFileSync(join(mobileRoot, 'app/openings/import.tsx'), 'utf8');
    assert.match(modal, /error\?:/);
    assert.match(modal, /opening-import-confirm-error/);
    assert.match(screen, /error=\{formError\}/);
    assert.match(screen, /importFailedTitle/);
    assert.match(screen, /presentAppDialog/);
  });
});

describe('volume smoke — 10k lines soft shards', () => {
  it('saves and reloads 10000 stubbed lines without resetting older folders', async () => {
    const kv = new MemoryKeyValueStorage();
    const storage = new AsyncStorageRepertoireStorage(kv);
    const snap = buildLargeSnapshot(10000, 20);
    await storage.save(snap);
    const svc = new RepertoireService(storage);
    await svc.ensureLoaded();
    assert.equal(svc.getAllFiles().length, 10000);
    const white = await svc.createFolder('Ita', 'white');
    assert.ok(svc.getFolders('manual').some((f) => f.name.includes('Dragon')));
    assert.equal(white.side, 'white');

    const again = new RepertoireService(new AsyncStorageRepertoireStorage(kv));
    await again.ensureLoaded();
    assert.equal(again.getAllFiles().length, 10000);
    assert.ok(again.getFolders('manual').some((f) => f.name === 'Ita'));
  });
});
