/**
 * Lot 06 reliability — effective activation SoT, bifurcation decode,
 * by-opening navigation (>8 folders), filters, empty/error, account isolation,
 * and aggregateFolderPedagogy cost on 1k / 5k lines.
 */
import assert from 'node:assert/strict';
import { describe, it, beforeEach, afterEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../../storage/AsyncKeyValueStorage.ts';
import { AsyncStorageRepertoireStorage } from '../../repertoire/storage/AsyncStorageRepertoireStorage.ts';
import { RepertoireService } from '../../repertoire/RepertoireService.ts';
import {
  openingReviewLineActivationStore,
} from '../../repertoire/OpeningReviewLineActivationStore.ts';
import {
  emptyOpeningReviewLineActivation,
  isReviewActivationReady,
} from '../../repertoire/openingReviewLineActivation.ts';
import { isLineEffectivelyActivatedForReview } from '../../repertoire/effectiveReviewActivation.ts';
import {
  listReviewPoolEntries,
  countReviewLines,
} from '../../repertoire/pickReviewLine.ts';
import { cachedTrainingPathsForPgn } from '../../repertoire/trainingPathsCache.ts';
import {
  emptyBifurcationAttribution,
  parseBifurcationAttribution,
  recordBifurcation,
  serializeBifurcationAttribution,
} from '../../repertoire/alternateContinuations.ts';
import { buildAttemptDetail } from '../../openingPedagogy/attemptErrors.ts';
import {
  aggregateFolderPedagogy,
  countPedagogicalStates,
  type PedagogicalLineState,
} from '../../openingPedagogy/index.ts';
import { openingStatsLineKey } from '../../openingStats/identity.ts';
import type { OpeningTrainingSession } from '../../openingStats/types.ts';
import {
  ATTEMPT_CATEGORY_COLORS,
  KNOWLEDGE_STATE_COLORS,
} from '../visualTokens.ts';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');

function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

function ped(
  fileId: string,
  pathId: string,
  state: PedagogicalLineState['state'],
): PedagogicalLineState {
  return {
    fileId,
    pathId,
    contentRevision: 1,
    state,
    independentRcaCount: state === 'acquired' ? 3 : 0,
    everAcquired: state === 'acquired' || state === 'consolidate',
    presentations: [],
    limitedHistoricalData: false,
    independentRcaNeeded: 0,
  };
}

function session(
  partial: Partial<OpeningTrainingSession> & { id: string },
): OpeningTrainingSession {
  return {
    exerciseMode: 'play',
    trainingSide: 'white',
    status: 'completed',
    startedAtIso: '2026-12-03T10:00:00.000Z',
    endedAtIso: '2026-12-03T10:05:00.000Z',
    activeDurationMs: 60_000,
    lineIds: ['p0'],
    fileIds: ['f'],
    expectedUserMoves: 4,
    presentedUserMoves: 4,
    resolvedUserMoves: 4,
    firstTryCorrect: 3,
    autonomousCorrect: 3,
    assistedCorrect: 0,
    wrongLegal: 1,
    technicalErrors: 0,
    hintsUsed: 0,
    revealedCount: 0,
    eventIds: [],
    ...partial,
  };
}

describe('Lot 06 reliability — effective activation', () => {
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

  it('folder/file disabled → line not effectively activated even if flag true', async () => {
    const folder = await svc.createFolder('Blancs', 'white', false);
    const file = await svc.importPgn(
      folder.id,
      'it.pgn',
      '[Event "?"]\n\n1. e4 e5 2. Nf3 Nc6 *',
      'Italienne',
    );
    await svc.migrateReviewLineActivation();
    const paths = cachedTrainingPathsForPgn(file.pgnText);
    assert.ok(paths[0]);
    await svc.setReviewLineActivated(file.id, paths[0]!.id, true);

    // Parent folder still disabled until ensureReviewGates — simulate gated file.
    await svc.setFolderEnabled(folder.id, false);
    await svc.setFileEnabled(file.id, false);

    const snap = openingReviewLineActivationStore.getSnapshot();
    const folderRow = svc.getFolder(folder.id)!;
    const fileRow = svc.getFile(file.id)!;
    assert.equal(
      isLineEffectivelyActivatedForReview(snap, folderRow, fileRow, paths[0]!.id),
      false,
    );
    const pool = listReviewPoolEntries(svc.getFolders(), svc.getAllFiles(), {
      activation: snap,
    });
    assert.equal(countReviewLines(pool), 0);
  });

  it('concordance with Mon entraînement pool after gates + line activation', async () => {
    const folder = await svc.createFolder('Blancs', 'white', true);
    const file = await svc.importPgn(
      folder.id,
      'it.pgn',
      '[Event "?"]\n\n1. e4 e5 2. Nf3 Nc6 *',
      'Italienne',
    );
    await svc.migrateReviewLineActivation();
    const paths = cachedTrainingPathsForPgn(file.pgnText);
    assert.ok(paths.length >= 1);

    // Migration may seed activations from gates — deactivate then activate one.
    for (const p of paths) {
      await svc.setReviewLineActivated(file.id, p.id, false);
    }
    await svc.setReviewLineActivated(file.id, paths[0]!.id, true);

    const snap = openingReviewLineActivationStore.getSnapshot();
    const folderRow = svc.getFolder(folder.id)!;
    const fileRow = svc.getFile(file.id)!;
    let activated = 0;
    for (const p of paths) {
      if (isLineEffectivelyActivatedForReview(snap, folderRow, fileRow, p.id)) {
        activated += 1;
      }
    }
    const pool = listReviewPoolEntries(svc.getFolders(), svc.getAllFiles(), {
      activation: snap,
    });
    assert.equal(activated, countReviewLines(pool));
    assert.equal(activated, 1);
  });

  it('acquired but not activated stays off the effective pool', async () => {
    const folder = await svc.createFolder('Blancs', 'white', true);
    const file = await svc.importPgn(
      folder.id,
      'it.pgn',
      '[Event "?"]\n\n1. e4 e5 2. Nf3 Nc6 *',
      'Italienne',
    );
    await svc.migrateReviewLineActivation();
    const paths = cachedTrainingPathsForPgn(file.pgnText);
    for (const p of paths) {
      await svc.setReviewLineActivated(file.id, p.id, false);
    }
    const snap = openingReviewLineActivationStore.getSnapshot();
    const folderRow = svc.getFolder(folder.id)!;
    const fileRow = svc.getFile(file.id)!;
    assert.equal(
      isLineEffectivelyActivatedForReview(snap, folderRow, fileRow, paths[0]!.id),
      false,
    );
    // Knowledge can still be acquired independently — counts stay exclusive.
    const states = [ped(file.id, paths[0]!.id, 'acquired')];
    const counts = countPedagogicalStates(states);
    assert.equal(counts.acquired, 1);
    assert.equal(counts.total, 1);
  });

  it('unready store never reports activation as available/true', () => {
    assert.equal(isReviewActivationReady(null), false);
    assert.equal(isReviewActivationReady(emptyOpeningReviewLineActivation()), false);
    assert.equal(
      isLineEffectivelyActivatedForReview(null, { id: 'd' } as never, { id: 'f' } as never, 'p'),
      false,
    );
  });
});

describe('Lot 06 reliability — bifurcation decode from Lot 04 serialize', () => {
  it('readBifurcation via parseBifurcationAttribution matches serialize fields', () => {
    let attr = emptyBifurcationAttribution({
      attemptId: 'att-1',
      fileId: 'f',
      pathId: 'p0',
      folderId: 'd',
      lineName: 'Main line',
    });
    attr = recordBifurcation(attr, {
      ply: 4,
      hit: {
        pathId: 'p1',
        fileId: 'f',
        folderId: 'd',
        plyIndex: 4,
        commonPrefixLength: 4,
        isTransposition: false,
        lineName: 'Side line A',
        reviewEligible: true,
        lineKey: 'f:p1',
      },
      offReviewProgramme: false,
    });
    attr = recordBifurcation(attr, {
      ply: 8,
      hit: {
        pathId: 'p2',
        fileId: 'f',
        folderId: 'd',
        plyIndex: 6,
        commonPrefixLength: 4,
        isTransposition: true,
        lineName: 'Transposed B',
        reviewEligible: true,
        lineKey: 'f:p2',
      },
      offReviewProgramme: false,
    });
    assert.equal(attr.creditMode, 'partial-from-join');

    const raw = serializeBifurcationAttribution(attr);
    // Guessed legacy field names must NOT be required.
    assert.equal((raw as { startPathId?: string }).startPathId, undefined);
    assert.equal(typeof (raw as { startedPathId?: string }).startedPathId, 'string');

    const parsed = parseBifurcationAttribution(raw);
    assert.ok(parsed);
    assert.equal(parsed!.startedPathId, 'p0');
    assert.equal(parsed!.creditPathId, 'p2');
    assert.equal(parsed!.creditMode, 'partial-from-join');
    assert.equal(parsed!.bifurcations.length, 2);

    const detail = buildAttemptDetail({
      session: session({
        id: 'att-1',
        lineIds: ['p0'],
        fileIds: ['f'],
        bifurcation: raw,
      }),
      events: [],
      fileId: 'f',
      pathId: 'p0',
      resolveLineName: ({ pathId }) =>
        pathId === 'p0'
          ? 'Main line'
          : pathId === 'p1'
            ? 'Side line A'
            : pathId === 'p2'
              ? 'Transposed B'
              : null,
    });
    assert.ok(detail?.bifurcation);
    assert.equal(detail!.bifurcation!.creditMode, 'partial-from-join');
    assert.equal(detail!.bifurcation!.startDisplayName, 'Main line');
    assert.equal(detail!.bifurcation!.workedDisplayName, 'Transposed B');
    assert.equal(detail!.bifurcation!.switches.length, 2);
    assert.equal(detail!.bifurcation!.switches[0]!.toDisplayName, 'Side line A');
    assert.equal(detail!.bifurcation!.switches[1]!.isTransposition, true);
    assert.ok(detail!.bifurcation!.evaluatedFromPly > 0);
  });

  it('preserves historical consultation when PGN names are gone', () => {
    let attr = emptyBifurcationAttribution({
      attemptId: 'att-hist',
      fileId: 'gone',
      pathId: 'old',
      folderId: 'd',
      lineName: 'Recorded name',
    });
    attr = recordBifurcation(attr, {
      ply: 2,
      hit: {
        pathId: 'new',
        fileId: 'gone',
        folderId: 'd',
        plyIndex: 2,
        commonPrefixLength: 2,
        isTransposition: false,
        lineName: 'Recorded target',
        reviewEligible: false,
        lineKey: 'gone:new',
      },
      offReviewProgramme: true,
    });
    assert.equal(attr.creditMode, 'withheld');
    const detail = buildAttemptDetail({
      session: session({
        id: 'att-hist',
        lineIds: ['old'],
        fileIds: ['gone'],
        bifurcation: serializeBifurcationAttribution(attr),
      }),
      events: [],
      fileId: 'gone',
      pathId: 'old',
      // No resolver — PGN deleted.
    });
    assert.ok(detail?.bifurcation);
    assert.equal(detail!.bifurcation!.creditMode, 'withheld');
    assert.equal(detail!.bifurcation!.workedDisplayName, null);
    assert.equal(detail!.bifurcation!.switches[0]!.toDisplayName, 'Recorded target');
  });

  it('full credit without switches keeps readable start name', () => {
    const attr = emptyBifurcationAttribution({
      attemptId: 'att-full',
      fileId: 'f',
      pathId: 'p0',
      folderId: 'd',
      lineName: 'Only line',
    });
    const detail = buildAttemptDetail({
      session: session({
        id: 'att-full',
        bifurcation: serializeBifurcationAttribution(attr),
      }),
      events: [],
      fileId: 'f',
      pathId: 'p0',
    });
    assert.ok(detail?.bifurcation);
    assert.equal(detail!.bifurcation!.creditMode, 'full');
    assert.equal(detail!.bifurcation!.startDisplayName, 'Only line');
    assert.equal(detail!.bifurcation!.switches.length, 0);
  });
});

describe('Lot 06 reliability — by-opening navigation & aggregation', () => {
  it('aggregates more than eight root folders without silent truncation', () => {
    const folders = Array.from({ length: 12 }, (_, i) => ({
      id: `root-${i}`,
      name: `Opening ${i}`,
      side: 'white' as const,
      enabled: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }));
    const states = new Map<string, PedagogicalLineState>();
    const lineFolderByKey = new Map<string, string>();
    const activatedByLineKey = new Map<string, boolean>();
    for (let i = 0; i < 12; i += 1) {
      const key = openingStatsLineKey(`f${i}`, `p${i}`);
      states.set(key, ped(`f${i}`, `p${i}`, i % 2 === 0 ? 'acquired' : 'learning'));
      lineFolderByKey.set(key, `root-${i}`);
      activatedByLineKey.set(key, i % 3 === 0);
    }
    const rows = aggregateFolderPedagogy({
      folders: folders as never,
      lineFolderByKey,
      states,
      activatedByLineKey,
    });
    assert.equal(rows.length, 12);
    assert.equal(rows.filter((r) => r.counts.total > 0).length, 12);
  });

  it('recursive parent includes child lines; denominators stay exclusive', () => {
    const folders = [
      {
        id: 'root',
        name: 'Root',
        side: 'white' as const,
        enabled: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'child',
        name: 'Child',
        parentId: 'root',
        side: 'white' as const,
        enabled: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    const states = new Map<string, PedagogicalLineState>([
      ['f:p1', ped('f', 'p1', 'acquired')],
      ['f:p2', ped('f', 'p2', 'unworked')],
    ]);
    const rows = aggregateFolderPedagogy({
      folders: folders as never,
      lineFolderByKey: new Map([
        ['f:p1', 'child'],
        ['f:p2', 'child'],
      ]),
      states,
      activatedByLineKey: new Map([
        ['f:p1', true],
        ['f:p2', false],
      ]),
    });
    const root = rows.find((r) => r.folderId === 'root')!;
    const child = rows.find((r) => r.folderId === 'child')!;
    assert.equal(child.counts.total, 2);
    assert.equal(root.counts.total, 2);
    assert.equal(
      root.counts.acquired + root.counts.consolidate + root.counts.learning + root.counts.unworked,
      root.counts.total,
    );
    assert.equal(root.activatedLines, 1);
  });

  it('stats UI no longer silently slices by-opening to 8', () => {
    const src = read('app/openings/stats.tsx');
    assert.equal(src.includes('.slice(0, 8)'), false);
    assert.match(src, /stats-by-opening-see-all/);
    assert.match(src, /setStateFilter\(null\)/);
    assert.match(src, /statsActivationUnavailable/);
    assert.match(src, /stats-activity-metrics/);
  });

  it('attempt detail never surfaces raw credit enums in the screen', () => {
    const src = read('app/openings/stats-attempt.tsx');
    assert.equal(src.includes("mode: model.bifurcation.creditMode"), false);
    assert.match(src, /attemptCreditFull/);
    assert.match(src, /attemptCreditPartial/);
    assert.match(src, /attemptCreditWithheld/);
    assert.match(src, /startDisplayName/);
  });
});

describe('Lot 06 reliability — visual tokens & empty states', () => {
  it('exports shared knowledge + attempt palettes for Lot 07', () => {
    assert.equal(KNOWLEDGE_STATE_COLORS.acquired, '#53BA90');
    assert.equal(KNOWLEDGE_STATE_COLORS.consolidate, '#E18579');
    assert.equal(KNOWLEDGE_STATE_COLORS.learning, '#79A7DC');
    assert.equal(KNOWLEDGE_STATE_COLORS.unworked, '#8995A5');
    assert.equal(ATTEMPT_CATEGORY_COLORS.perfect, '#53BA90');
    assert.equal(ATTEMPT_CATEGORY_COLORS.revealed, '#E18579');
  });

  it('empty aggregation and missing bifurcation stay safe', () => {
    const rows = aggregateFolderPedagogy({
      folders: [],
      lineFolderByKey: new Map(),
      states: new Map(),
    });
    assert.deepEqual(rows, []);
    const detail = buildAttemptDetail({
      session: session({ id: 'no-bif' }),
      events: [],
      fileId: 'f',
      pathId: 'p0',
    });
    assert.ok(detail);
    assert.equal(detail!.bifurcation, null);
  });
});

describe('Lot 06 reliability — account isolation of activation counts', () => {
  it('separate KV stores do not share activation snapshots', async () => {
    const kvA = new MemoryKeyValueStorage();
    const kvB = new MemoryKeyValueStorage();

    openingReviewLineActivationStore.installStorageForTests(kvA);
    const svcA = new RepertoireService(new AsyncStorageRepertoireStorage(kvA));
    await svcA.ensureLoaded();
    const folderA = await svcA.createFolder('A', 'white', true);
    const fileA = await svcA.importPgn(
      folderA.id,
      'a.pgn',
      '[Event "?"]\n\n1. e4 e5 *',
      'A',
    );
    await svcA.migrateReviewLineActivation();
    const pathA = cachedTrainingPathsForPgn(fileA.pgnText)[0]!;
    await svcA.setReviewLineActivated(fileA.id, pathA.id, true);
    const snapA = structuredClone(openingReviewLineActivationStore.getSnapshot());
    assert.ok(snapA);
    assert.equal(
      isLineEffectivelyActivatedForReview(
        snapA,
        svcA.getFolder(folderA.id),
        svcA.getFile(fileA.id),
        pathA.id,
      ),
      true,
    );

    openingReviewLineActivationStore.installStorageForTests(kvB);
    const svcB = new RepertoireService(new AsyncStorageRepertoireStorage(kvB));
    await svcB.ensureLoaded();
    await svcB.migrateReviewLineActivation();
    const snapB = openingReviewLineActivationStore.getSnapshot();
    assert.ok(snapB);
    // B has no files — pool empty, and A's line key is absent from B's snap.
    assert.equal(
      countReviewLines(
        listReviewPoolEntries(svcB.getFolders(), svcB.getAllFiles(), {
          activation: snapB,
        }),
      ),
      0,
    );
    assert.equal(
      isLineEffectivelyActivatedForReview(
        snapB,
        svcA.getFolder(folderA.id),
        svcA.getFile(fileA.id),
        pathA.id,
      ),
      false,
    );

    openingReviewLineActivationStore.installStorageForTests(defaultKeyValueStorage);
  });
});

describe('Lot 06 reliability — aggregateFolderPedagogy performance', () => {
  function bench(lineCount: number, folderCount: number) {
    const folders = Array.from({ length: folderCount }, (_, i) => ({
      id: `d${i}`,
      name: `D${i}`,
      parentId: i > 0 ? `d${Math.floor((i - 1) / 3)}` : undefined,
      side: 'white' as const,
      enabled: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }));
    const states = new Map<string, PedagogicalLineState>();
    const lineFolderByKey = new Map<string, string>();
    const activatedByLineKey = new Map<string, boolean>();
    const lastActivityByLineKey = new Map<string, string>();
    for (let i = 0; i < lineCount; i += 1) {
      const key = openingStatsLineKey(`f${i}`, `p${i}`);
      const state =
        i % 4 === 0
          ? 'acquired'
          : i % 4 === 1
            ? 'consolidate'
            : i % 4 === 2
              ? 'learning'
              : 'unworked';
      states.set(key, ped(`f${i}`, `p${i}`, state));
      lineFolderByKey.set(key, `d${i % folderCount}`);
      activatedByLineKey.set(key, i % 5 === 0);
      if (i % 7 === 0) {
        lastActivityByLineKey.set(key, `2026-06-${String((i % 28) + 1).padStart(2, '0')}T12:00:00.000Z`);
      }
    }
    const t0 = Date.now();
    const rows = aggregateFolderPedagogy({
      folders: folders as never,
      lineFolderByKey,
      states,
      activatedByLineKey,
      lastActivityByLineKey,
    });
    const ms = Date.now() - t0;
    assert.equal(rows.length, folderCount);
    return ms;
  }

  it('1 000 lines / 80 folders completes quickly', () => {
    const ms = bench(1_000, 80);
    assert.ok(ms < 500, `expected <500ms, got ${ms}ms`);
  });

  it('5 000 lines / 200 folders completes with representative history', () => {
    const ms = bench(5_000, 200);
    assert.ok(ms < 2_000, `expected <2000ms, got ${ms}ms`);
  });
});
