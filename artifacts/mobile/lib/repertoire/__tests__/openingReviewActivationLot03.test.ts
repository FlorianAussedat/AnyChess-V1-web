/**
 * Lot 03 — progressive learning / review line activation.
 */
import assert from 'node:assert/strict';
import { describe, it, beforeEach, afterEach } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { AsyncStorageRepertoireStorage } from '../storage/AsyncStorageRepertoireStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { SYNCABLE_STORAGE_KEYS } from '../../cloud/syncableKeys.ts';
import { isOpeningsCorpusStorageKey } from '../../openingsSqlite/openingsCorpus.ts';
import { mergeDocumentPayload } from '../../cloud/mergeDocuments.ts';
import { RepertoireService } from '../RepertoireService.ts';
import {
  OpeningReviewLineActivationStore,
  openingReviewLineActivationStore,
} from '../OpeningReviewLineActivationStore.ts';
import {
  emptyOpeningReviewLineActivation,
  folderActivationCounts,
  isLineActivatedForReview,
  isReviewActivationReady,
  learningPartitionCounts,
  validateOpeningReviewLineActivation,
} from '../openingReviewLineActivation.ts';
import { listReviewPoolEntries } from '../pickReviewLine.ts';
import { cachedTrainingPathsForPgn } from '../trainingPathsCache.ts';
import { buildOpeningExerciseEndMenu } from '../../openingExerciseNav/endActions.ts';
import { openingLineKey } from '../openingMastery.ts';
import { defaultKeyValueStorage } from '../../storage/AsyncKeyValueStorage.ts';

const PGN = `[Event "Lot03"]\n\n1. e4 e5 2. Nf3 Nc6 *`;
const PGN_BRANCHY = `[Event "B"]\n\n1. d4 d5 (1... Nf6) 2. c4 *`;

describe('opening review line activation model', () => {
  it('partitions knowledge × activation exclusively', () => {
    const counts = learningPartitionCounts([
      { activated: false, knowledge: 'unworked' },
      { activated: false, knowledge: 'learning' },
      { activated: false, knowledge: 'acquired' },
      { activated: true, knowledge: 'unworked' },
      { activated: true, knowledge: 'acquired' },
    ]);
    assert.equal(counts.toDiscover, 1);
    assert.equal(counts.inLearning, 1);
    assert.equal(counts.knownInactive, 1);
    assert.equal(counts.activatedReview, 2);
    assert.equal(counts.total, 5);
    assert.equal(folderActivationCounts(10, 4).triState, 'partial');
    assert.equal(folderActivationCounts(10, 0).triState, 'none');
    assert.equal(folderActivationCounts(10, 10).triState, 'all');
  });

  it('unloaded / pre-migration activation is off for pool safety', () => {
    assert.equal(isReviewActivationReady(null), false);
    assert.equal(isLineActivatedForReview(null, 'f', 'p'), false);
    assert.equal(isLineActivatedForReview(emptyOpeningReviewLineActivation(), 'f', 'p'), false);
  });
});

describe('OpeningReviewLineActivationStore', () => {
  let kv: MemoryKeyValueStorage;

  beforeEach(() => {
    kv = new MemoryKeyValueStorage();
    openingReviewLineActivationStore.installStorageForTests(kv);
  });

  afterEach(() => {
    openingReviewLineActivationStore.installStorageForTests(defaultKeyValueStorage);
  });

  it('migrates legacy enabled pool then defaults new lines to inactive', async () => {
    const svc = new RepertoireService(new AsyncStorageRepertoireStorage(kv));
    await svc.ensureLoaded();
    const folder = await svc.createFolder('Sicilienne', 'black', true);
    const file = await svc.importPgn(folder.id, 'najdorf.pgn', PGN, 'Najdorf');
    assert.equal(file.enabled, false);
    await svc.setFileEnabled(file.id, true);

    assert.equal(openingReviewLineActivationStore.isReady(), true);
    const paths = cachedTrainingPathsForPgn(file.pgnText);
    assert.equal(
      openingReviewLineActivationStore.isActivated(file.id, paths[0]!.id),
      true,
    );

    const again = await svc.migrateReviewLineActivation();
    assert.equal(again.migrated, false);

    const fresh = await svc.importPgn(folder.id, 'dragon.pgn', PGN_BRANCHY, 'Dragon');
    assert.equal(fresh.enabled, false);
    const freshPaths = cachedTrainingPathsForPgn(fresh.pgnText);
    for (const p of freshPaths) {
      assert.equal(openingReviewLineActivationStore.isActivated(fresh.id, p.id), false);
    }
    const pool = listReviewPoolEntries(svc.getFolders(), svc.getAllFiles(), {
      activation: openingReviewLineActivationStore.getSnapshot(),
    });
    const poolFiles = new Set(pool.map((e) => e.file.id));
    assert.equal(poolFiles.has(file.id), true);
    assert.equal(poolFiles.has(fresh.id), false);

    // Individual CTA path — no collective setFileEnabled sync.
    await svc.setReviewLineActivated(fresh.id, freshPaths[0]!.id, true);
    const pool2 = listReviewPoolEntries(svc.getFolders(), svc.getAllFiles(), {
      activation: openingReviewLineActivationStore.getSnapshot(),
    });
    const activatedPaths = pool2
      .filter((e) => e.file.id === fresh.id)
      .flatMap((e) => e.paths.map((p) => p.id));
    assert.deepEqual(activatedPaths, [freshPaths[0]!.id]);
    assert.ok(freshPaths.length === 1 || activatedPaths.length < freshPaths.length);
  });

  it('deactivate then reactivate preserves activation document keys', async () => {
    const act = new OpeningReviewLineActivationStore(kv);
    await act.ensureLoaded();
    await act.migrateLegacyReviewActivation([], []);
    await act.setLineActivated('f1', 'pathA', true);
    await act.setLineActivated('f1', 'pathA', false);
    assert.equal(act.isActivated('f1', 'pathA'), false);
    await act.setLineActivated('f1', 'pathA', true);
    assert.equal(act.isActivated('f1', 'pathA'), true);
    const raw = JSON.parse((await kv.getItem(StorageKeys.openingReviewLineActivation.key))!);
    assert.equal(raw.lines[openingLineKey('f1', 'pathA')].activated, true);
  });

  it('registers syncable corpus document', () => {
    assert.ok(SYNCABLE_STORAGE_KEYS.includes(StorageKeys.openingReviewLineActivation.key));
    assert.equal(isOpeningsCorpusStorageKey(StorageKeys.openingReviewLineActivation.key), true);
    // Lot 11 added community download journals → 24 syncable corpus keys.
    assert.equal(SYNCABLE_STORAGE_KEYS.length, 24);
    assert.ok(validateOpeningReviewLineActivation(emptyOpeningReviewLineActivation()));
  });

  it('merges LWW line activations with tombstones', () => {
    const local = {
      version: 1,
      migratedAt: '2026-01-02T00:00:00.000Z',
      lines: {
        'a:p1': { activated: true, updatedAt: '2026-01-02T00:00:00.000Z' },
      },
      syncDeletedIds: [],
    };
    const remote = {
      version: 1,
      migratedAt: '2026-01-01T00:00:00.000Z',
      lines: {
        'a:p1': { activated: false, updatedAt: '2026-01-01T00:00:00.000Z' },
        'b:p1': { activated: true, updatedAt: '2026-01-01T00:00:00.000Z' },
      },
      syncDeletedIds: ['line:b:p1'],
    };
    const merged = JSON.parse(
      mergeDocumentPayload(
        StorageKeys.openingReviewLineActivation.key,
        JSON.stringify(local),
        JSON.stringify(remote),
      )!,
    );
    assert.equal(merged.lines['a:p1'].activated, true);
    assert.equal(merged.lines['b:p1'], undefined);
    assert.ok(merged.syncDeletedIds.includes('line:b:p1'));
  });
});

describe('lot 03 end menu + selection matrix', () => {
  it('offers add-to-review on learning contexts without auto-activating', () => {
    const menu = buildOpeningExerciseEndMenu({
      context: 'folder',
      mode: 'play',
      phase: 'line-complete',
      canAddToReview: true,
      highlightAddToReview: true,
    });
    const add = menu.actions.find((a) => a.id === 'add-to-review');
    assert.ok(add);
    assert.equal(add!.primary, true);
    assert.ok(menu.actions.some((a) => a.id === 'replay-line'));
    assert.ok(menu.actions.some((a) => a.id === 'learn-another'));
    assert.ok(menu.actions.some((a) => a.id === 'return-to-folder'));
  });

  it('does not offer add-to-review during assistance / reveal phases', () => {
    const menu = buildOpeningExerciseEndMenu({
      context: 'folder',
      mode: 'play',
      phase: 'out-of-theory',
      canAddToReview: true,
      highlightAddToReview: true,
    });
    assert.equal(
      menu.actions.some((a) => a.id === 'add-to-review'),
      false,
    );
  });

  it('counts lines that still need activation for collective confirms', async () => {
    const kv = new MemoryKeyValueStorage();
    openingReviewLineActivationStore.installStorageForTests(kv);
    try {
      const svc = new RepertoireService(new AsyncStorageRepertoireStorage(kv));
      await svc.ensureLoaded();
      const folder = await svc.createFolder('Y', 'white', true);
      const file = await svc.importPgn(folder.id, 'b.pgn', PGN);
      await svc.migrateReviewLineActivation();
      const { countLinesNeedingActivation } = await import('../openingReviewLineActivation.ts');
      const before = countLinesNeedingActivation(
        [file],
        openingReviewLineActivationStore.getSnapshot(),
        cachedTrainingPathsForPgn,
      );
      assert.ok(before >= 1);
      const paths = cachedTrainingPathsForPgn(file.pgnText);
      await svc.setReviewLineActivated(file.id, paths[0]!.id, true);
      const after = countLinesNeedingActivation(
        [file],
        openingReviewLineActivationStore.getSnapshot(),
        cachedTrainingPathsForPgn,
      );
      assert.equal(after, before - 1);
    } finally {
      openingReviewLineActivationStore.installStorageForTests(defaultKeyValueStorage);
    }
  });

  it('empty activated pool yields zero review entries (no silent fallback)', async () => {
    const kv = new MemoryKeyValueStorage();
    openingReviewLineActivationStore.installStorageForTests(kv);
    try {
      const svc = new RepertoireService(new AsyncStorageRepertoireStorage(kv));
      await svc.ensureLoaded();
      const folder = await svc.createFolder('X', 'white', true);
      await svc.importPgn(folder.id, 'a.pgn', PGN);
      await svc.migrateReviewLineActivation();
      const pool = listReviewPoolEntries(svc.getFolders(), svc.getAllFiles(), {
        activation: openingReviewLineActivationStore.getSnapshot(),
      });
      assert.equal(pool.length, 0);
    } finally {
      openingReviewLineActivationStore.installStorageForTests(defaultKeyValueStorage);
    }
  });
});
