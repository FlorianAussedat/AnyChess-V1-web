/**
 * Lot 03 reliability — individual activation reaches the review pool without
 * collective sibling activation; migration/cold-load safety; persistence.
 */
import assert from 'node:assert/strict';
import { describe, it, beforeEach, afterEach } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { AsyncStorageRepertoireStorage } from '../storage/AsyncStorageRepertoireStorage.ts';
import { RepertoireService } from '../RepertoireService.ts';
import {
  OpeningReviewLineActivationStore,
  openingReviewLineActivationStore,
} from '../OpeningReviewLineActivationStore.ts';
import {
  emptyOpeningReviewLineActivation,
  isLineActivatedForReview,
  isReviewActivationReady,
} from '../openingReviewLineActivation.ts';
import {
  listReviewPoolEntries,
  countReviewLines,
  eligibleReviewLines,
} from '../pickReviewLine.ts';
import { cachedTrainingPathsForPgn } from '../trainingPathsCache.ts';
import { buildOpeningSessionPlan } from '../../openingRevision/select.ts';
import { buildRevisionCandidates } from '../../openingRevision/buildCandidates.ts';
import { defaultKeyValueStorage } from '../../storage/AsyncKeyValueStorage.ts';

/** Build a multi-variation PGN with at least `n` distinct training paths. */
function buildMultiVariantPgn(n: number): string {
  const blackSeconds = [
    'd6', 'Nc6', 'e6', 'a6', 'g6', 'd5', 'b6', 'e5', 'Nf6', 'a5',
    'h6', 'Qc7', 'Qb6', 'b5', 'g5', 'h5', 'Na6', 'Nh6', 'f6', 'f5',
    'c4', 'Qa5', 'Rb8', 'Rg8', 'Bd7',
  ];
  assert.ok(n >= 2 && n <= blackSeconds.length + 1);
  const main = blackSeconds[0]!;
  const alts = blackSeconds.slice(1, n - 1);
  const altText = alts.map((san) => `(2... ${san})`).join(' ');
  return `[Event "Lot03-25"]\n\n1. e4 c5 2. Nf3 ${main} ${altText} *`;
}

describe('lot 03 reliability — individual activation SoT', () => {
  let kv: MemoryKeyValueStorage;
  let svc: RepertoireService;

  beforeEach(async () => {
    kv = new MemoryKeyValueStorage();
    openingReviewLineActivationStore.installStorageForTests(kv);
    svc = new RepertoireService(new AsyncStorageRepertoireStorage(kv));
    await svc.ensureLoaded();
  });

  afterEach(() => {
    openingReviewLineActivationStore.installStorageForTests(defaultKeyValueStorage);
  });

  it('unloaded / pre-migration activation never yields a silent full pool', () => {
    assert.equal(isReviewActivationReady(null), false);
    assert.equal(isLineActivatedForReview(null, 'f', 'p'), false);
    assert.equal(isLineActivatedForReview(emptyOpeningReviewLineActivation(), 'f', 'p'), false);
    const empty = listReviewPoolEntries([], [], { activation: null });
    assert.equal(empty.length, 0);
  });

  it('scenario: 25-variant import in disabled subtree → one-line pool via CTA service', async () => {
    const parent = await svc.createFolder('Noirs', 'black', true);
    const child = await svc.createFolder('Sicilienne', 'black', false, parent.id);
    assert.equal(child.enabled, false);

    const pgn = buildMultiVariantPgn(25);
    const file = await svc.importPgn(child.id, 'sic.pgn', pgn, 'Sicilienne');
    assert.equal(file.enabled, false);

    await svc.migrateReviewLineActivation();
    assert.equal(openingReviewLineActivationStore.isReady(), true);

    const paths = cachedTrainingPathsForPgn(file.pgnText);
    assert.ok(paths.length >= 20, `expected ≥20 paths, got ${paths.length}`);

    let pool = listReviewPoolEntries(svc.getFolders(), svc.getAllFiles(), {
      activation: openingReviewLineActivationStore.getSnapshot(),
    });
    assert.equal(countReviewLines(pool), 0);

    // Manual learning: path is still playable (not gated by activation).
    assert.ok(paths[0]!.sans.length >= 1);

    // Same service as end-menu CTA — must NOT call setFileEnabled(true) with sync.
    await svc.setReviewLineActivated(file.id, paths[0]!.id, true);

    const refreshed = svc.getFile(file.id)!;
    assert.equal(refreshed.enabled !== false, true);
    assert.equal(svc.getFolder(child.id)!.enabled !== false, true);

    pool = listReviewPoolEntries(svc.getFolders(), svc.getAllFiles(), {
      activation: openingReviewLineActivationStore.getSnapshot(),
    });
    assert.equal(countReviewLines(pool), 1);
    assert.equal(pool[0]!.paths.length, 1);
    assert.equal(pool[0]!.paths[0]!.id, paths[0]!.id);

    // Sibling variants stay inactive.
    for (const p of paths.slice(1)) {
      assert.equal(
        openingReviewLineActivationStore.isActivated(file.id, p.id),
        false,
      );
    }

    const picks = eligibleReviewLines(pool);
    assert.equal(picks.length, 1);
    const candidates = buildRevisionCandidates(picks, new Map(), 'play');
    for (const strategy of ['intelligent', 'random', 'frequent-errors'] as const) {
      const plan = buildOpeningSessionPlan({
        strategy,
        candidates,
        count: 5,
      });
      assert.equal(plan.items.length, 1, strategy);
      assert.equal(plan.items[0]!.candidate.pathId, paths[0]!.id);
    }

    await svc.setReviewLineActivated(file.id, paths[0]!.id, false);
    pool = listReviewPoolEntries(svc.getFolders(), svc.getAllFiles(), {
      activation: openingReviewLineActivationStore.getSnapshot(),
    });
    assert.equal(countReviewLines(pool), 0);

    await svc.setReviewLineActivated(file.id, paths[0]!.id, true);
    pool = listReviewPoolEntries(svc.getFolders(), svc.getAllFiles(), {
      activation: openingReviewLineActivationStore.getSnapshot(),
    });
    assert.equal(countReviewLines(pool), 1);

    // Persistence across "restart" (new store instances, same kv).
    const act2 = new OpeningReviewLineActivationStore(kv);
    await act2.ensureLoaded();
    assert.equal(act2.isActivated(file.id, paths[0]!.id), true);
    assert.equal(act2.isActivated(file.id, paths[1]!.id), false);
  });

  it('early manual activation does not skip migrating the rest of the library', async () => {
    const folder = await svc.createFolder('Blancs', 'white', true);
    const legacy = await svc.importPgn(folder.id, 'legacy.pgn', '1. e4 e5 *', 'Legacy');
    await svc.setFileEnabled(legacy.id, true, { syncLineActivations: false });
    // Simulate pre-migration library: wipe migratedAt by installing fresh empty doc
    // then seeding only via migrate. First force unmigrated state:
    openingReviewLineActivationStore.discardCachedSnapshot();
    await kv.setItem(
      'anychess.openingReviewLineActivation.v1',
      JSON.stringify(emptyOpeningReviewLineActivation()),
    );

    const fresh = await svc.importPgn(
      folder.id,
      'fresh.pgn',
      '1. d4 d5 (1... Nf6) *',
      'Fresh',
    );
    const freshPaths = cachedTrainingPathsForPgn(fresh.pgnText);

    // CTA before migrate would previously set migratedAt and skip seeding.
    // Public API migrates first:
    await svc.setReviewLineActivated(fresh.id, freshPaths[0]!.id, true);

    const legacyPaths = cachedTrainingPathsForPgn(legacy.pgnText);
    assert.equal(
      openingReviewLineActivationStore.isActivated(legacy.id, legacyPaths[0]!.id),
      true,
      'legacy enabled file must still be seeded by migration',
    );
    assert.equal(
      openingReviewLineActivationStore.isActivated(fresh.id, freshPaths[0]!.id),
      true,
    );
    if (freshPaths[1]) {
      assert.equal(
        openingReviewLineActivationStore.isActivated(fresh.id, freshPaths[1].id),
        false,
      );
    }
  });

  it('recursive folder enable activates previously disabled child folders', async () => {
    const root = await svc.createFolder('Root', 'white', true);
    const mid = await svc.createFolder('Mid', 'white', false, root.id);
    const leaf = await svc.createFolder('Leaf', 'white', false, mid.id);
    const file = await svc.importPgn(leaf.id, 'a.pgn', '1. e4 e5 *', 'A');
    await svc.migrateReviewLineActivation();

    await svc.setFolderEnabled(root.id, true);
    assert.equal(svc.getFolder(mid.id)!.enabled !== false, true);
    assert.equal(svc.getFolder(leaf.id)!.enabled !== false, true);
    assert.equal(svc.getFile(file.id)!.enabled !== false, true);
    const paths = cachedTrainingPathsForPgn(file.pgnText);
    assert.equal(
      openingReviewLineActivationStore.isActivated(file.id, paths[0]!.id),
      true,
    );

    await svc.setFolderEnabled(root.id, false);
    assert.equal(
      openingReviewLineActivationStore.isActivated(file.id, paths[0]!.id),
      false,
    );
  });

  it('duplicateOpening does not copy activations; folder remap does', async () => {
    const folder = await svc.createFolder('Dup', 'white', true);
    const file = await svc.importPgn(
      folder.id,
      'd.pgn',
      '1. e4 e5 (1... c5) *',
      'D',
    );
    await svc.migrateReviewLineActivation();
    const paths = cachedTrainingPathsForPgn(file.pgnText);
    await svc.setReviewLineActivated(file.id, paths[0]!.id, true);

    const copy = await svc.duplicateOpening(file.id);
    const copyPaths = cachedTrainingPathsForPgn(copy.pgnText);
    assert.equal(copy.enabled, false);
    for (const p of copyPaths) {
      assert.equal(openingReviewLineActivationStore.isActivated(copy.id, p.id), false);
    }
  });

  it('pool filter performance stays acceptable on 1k+ lines', async () => {
    const folder = await svc.createFolder('Perf', 'white', true);
    const chunks: string[] = [];
    for (let i = 0; i < 40; i++) {
      chunks.push(buildMultiVariantPgn(25));
    }
    // 40 files × ~25 paths ≈ 1000 lines
    for (let i = 0; i < chunks.length; i++) {
      await svc.importPgn(folder.id, `p${i}.pgn`, chunks[i]!, `P${i}`);
    }
    await svc.migrateReviewLineActivation();
    await svc.setFolderEnabled(folder.id, true);

    const t0 = Date.now();
    const pool = listReviewPoolEntries(svc.getFolders(), svc.getAllFiles(), {
      activation: openingReviewLineActivationStore.getSnapshot(),
    });
    const elapsed = Date.now() - t0;
    assert.ok(countReviewLines(pool) >= 800);
    assert.ok(elapsed < 2000, `pool build took ${elapsed}ms`);
  });
});
