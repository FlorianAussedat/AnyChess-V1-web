/**
 * Lot 05 reliability — scope persistence, mode-pure dues, learning pedagogy,
 * frequent-error perimeter, calendar overdue, concurrent load generation,
 * corpus timing smoke.
 */
import assert from 'node:assert/strict';
import { describe, it, beforeEach, afterEach } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { AsyncStorageRepertoireStorage } from '../../repertoire/storage/AsyncStorageRepertoireStorage.ts';
import { RepertoireService } from '../../repertoire/RepertoireService.ts';
import {
  openingReviewLineActivationStore,
} from '../../repertoire/OpeningReviewLineActivationStore.ts';
import { cachedTrainingPathsForPgn } from '../../repertoire/trainingPathsCache.ts';
import { defaultKeyValueStorage } from '../../storage/AsyncKeyValueStorage.ts';
import {
  __resetOpeningSessionQueueForTests,
  buildOpeningSessionPlan,
  buildRevisionCandidates,
  resolveNextReviewPick,
  setOpeningSessionPlan,
  setOpeningSessionScope,
  openingSessionHasScope,
  OPENING_SESSION_LENGTH_FREE,
} from '../../openingRevision/index.ts';
import { eligibleReviewLines, listReviewPoolEntries } from '../../repertoire/pickReviewLine.ts';
import {
  buildDueSchedule,
  buildIntelligentTrainingProgramme,
  buildLearningSuggestions,
  daysOverdueCalendar,
  filterFilesByScope,
  folderIdsInScope,
  localCalendarDayOffset,
  reasonFromSelection,
  startOfLocalDayMs,
  addLocalCalendarDays,
} from '../index.ts';
import { emptyAdaptiveState } from '../../openingRevision/score.ts';
import type { OpeningRevisionCandidate } from '../../openingRevision/types.ts';
import type { OpeningMoveAttemptEvent, OpeningTrainingSession } from '../../openingStats/types.ts';
import { fixedOpeningRevisionClock } from '../../openingRevision/clock.ts';
import type { PedagogicalLineState } from '../../openingPedagogy/types.ts';

const PGN = `[Event "Lot05"]\n\n1. e4 e5 2. Nf3 Nc6 *`;
const PGN_BRANCH = `[Event "B"]\n\n1. d4 d5 (1... Nf6) 2. c4 *`;

function candidate(partial: {
  fileId: string;
  pathId: string;
  folderId?: string;
  side?: 'white' | 'black';
  status?: OpeningRevisionCandidate['state']['status'];
  nextDueAtIso?: string | null;
  scorePercent?: number | null;
  outcomeHistory?: OpeningRevisionCandidate['state']['outcomeHistory'];
  exerciseMode?: 'play' | 'recite-line';
}): OpeningRevisionCandidate {
  const state = emptyAdaptiveState({
    fileId: partial.fileId,
    pathId: partial.pathId,
    contentRevision: 1,
    exerciseMode: partial.exerciseMode ?? 'play',
    trainingSide: partial.side ?? 'white',
  });
  state.status = partial.status ?? 'new';
  state.nextDueAtIso = partial.nextDueAtIso ?? null;
  state.scorePercent = partial.scorePercent === undefined ? null : partial.scorePercent;
  state.outcomeHistory = partial.outcomeHistory ?? [];
  return {
    fileId: partial.fileId,
    pathId: partial.pathId,
    folderId: partial.folderId ?? 'folder-a',
    side: partial.side ?? 'white',
    contentRevision: 1,
    displayName: partial.pathId,
    pathSans: ['e4', 'e5'],
    state,
  };
}

function makeEvent(partial: {
  fileId: string;
  pathId: string;
  sessionId: string;
  plyIndex?: number;
  outcome?: OpeningMoveAttemptEvent['outcome'] | 'perfect';
  exerciseMode?: OpeningMoveAttemptEvent['exerciseMode'];
  atIso?: string;
}): OpeningMoveAttemptEvent {
  const atIso = partial.atIso ?? '2026-01-01T12:00:00.000Z';
  return {
    id: `ev-${partial.sessionId}-${partial.plyIndex ?? 0}`,
    sessionId: partial.sessionId,
    atIso,
    atMs: Date.parse(atIso),
    exerciseMode: partial.exerciseMode ?? 'play',
    trainingSide: 'white',
    plyIndex: partial.plyIndex ?? 0,
    expectedSan: 'e4',
    proposedSan: partial.outcome === 'perfect' ? 'e4' : 'd4',
    fenBefore: 'start',
    outcome: (partial.outcome ?? 'wrong-legal') as OpeningMoveAttemptEvent['outcome'],
    revealed: false,
    hintUsed: false,
    assisted: false,
    attemptsOnPly: 1,
    wrongCountOnPly: partial.outcome === 'perfect' ? 0 : 1,
    firstTrySuccess: partial.outcome === 'perfect',
    autonomousSuccess: partial.outcome === 'perfect',
    responseTimeMs: 500,
    line: {
      fileId: partial.fileId,
      pathId: partial.pathId,
      contentRevision: 1,
      chessFingerprint: null,
      side: 'white',
    },
  };
}

describe('Lot 05 reliability', () => {
  let kv: MemoryKeyValueStorage;
  let svc: RepertoireService;

  beforeEach(async () => {
    kv = new MemoryKeyValueStorage();
    openingReviewLineActivationStore.installStorageForTests(kv);
    svc = new RepertoireService(new AsyncStorageRepertoireStorage(kv));
    await svc.ensureLoaded();
    __resetOpeningSessionQueueForTests();
  });

  afterEach(() => {
    openingReviewLineActivationStore.installStorageForTests(defaultKeyValueStorage);
    __resetOpeningSessionQueueForTests();
  });

  it('fallback reason is never presented as consolidate without evidence', () => {
    assert.equal(reasonFromSelection('fallback').code, 'fallback');
    assert.equal(reasonFromSelection('fallback', { recentAssisted: true }).code, 'recent-assisted');
    assert.equal(reasonFromSelection('fallback', { fragile: true }).code, 'fragile');
  });

  it('local calendar offset survives DST-style 23/25h day lengths', () => {
    // Construct two local midnights 2 days apart via Date.setDate (DST-safe).
    const start = startOfLocalDayMs(Date.parse('2026-03-28T12:00:00.000Z'));
    const plus2 = addLocalCalendarDays(start, 2);
    assert.equal(localCalendarDayOffset(plus2 + 3_600_000, start), 2);
    assert.equal(localCalendarDayOffset(start - 3_600_000, start), -1);
  });

  it('overdue dues fold into today and are not dropped', () => {
    const now = Date.parse('2026-06-10T15:00:00.000Z');
    const overdue = candidate({
      fileId: 'f',
      pathId: 'old',
      status: 'due',
      nextDueAtIso: '2026-06-01T10:00:00.000Z',
      scorePercent: 40,
      outcomeHistory: ['perfect'],
    });
    const laterToday = candidate({
      fileId: 'f',
      pathId: 'later',
      status: 'learning',
      nextDueAtIso: new Date(now + 2 * 3_600_000).toISOString(),
      scorePercent: 60,
      outcomeHistory: ['perfect'],
    });
    const future = candidate({
      fileId: 'f',
      pathId: 'fut',
      status: 'learning',
      nextDueAtIso: '2026-06-12T10:00:00.000Z',
      scorePercent: 70,
      outcomeHistory: ['perfect'],
    });
    const none = candidate({ fileId: 'f', pathId: 'none', status: 'new' });
    const schedule = buildDueSchedule([overdue, laterToday, future, none], now, 7);
    assert.ok((schedule[0]!.overdueCount ?? 0) >= 1);
    assert.ok(schedule[0]!.count >= 2); // overdue + later today
    assert.equal(daysOverdueCalendar(overdue.state.nextDueAtIso, now) >= 1, true);
    assert.ok(schedule.some((d) => d.offset === 2 && d.count >= 1));
  });

  it('recursive folder scope includes descendants and excludes siblings', async () => {
    const root = await svc.createFolder('Noirs', 'black', true);
    const child = await svc.createFolder('Sicilienne', 'black', true, root.id);
    const sibling = await svc.createFolder('Française', 'black', true, root.id);
    const inChild = await svc.importPgn(child.id, 'a.pgn', PGN, 'Najdorf');
    const inSibling = await svc.importPgn(sibling.id, 'b.pgn', PGN, 'Advance');
    await svc.migrateReviewLineActivation();
    const pathsA = cachedTrainingPathsForPgn(inChild.pgnText);
    const pathsB = cachedTrainingPathsForPgn(inSibling.pgnText);
    await svc.setReviewLineActivated(inChild.id, pathsA[0]!.id, true);
    await svc.setReviewLineActivated(inSibling.id, pathsB[0]!.id, true);

    const folders = svc.getFolders();
    const files = svc.getAllFiles();
    const scope = { side: 'black' as const, folderId: child.id };
    const ids = folderIdsInScope(folders, child.id)!;
    assert.ok(ids.has(child.id));
    assert.equal(ids.has(sibling.id), false);
    const scopedFiles = filterFilesByScope(folders, files, scope);
    assert.ok(scopedFiles.some((f) => f.id === inChild.id));
    assert.equal(scopedFiles.some((f) => f.id === inSibling.id), false);
  });

  it('free black-only session keeps scope after soft plan drain', async () => {
    const white = await svc.createFolder('Blancs', 'white', true);
    const black = await svc.createFolder('Noirs', 'black', true);
    const wf = await svc.importPgn(white.id, 'w.pgn', PGN, 'Italian');
    const bf = await svc.importPgn(black.id, 'b.pgn', PGN_BRANCH, 'Slav');
    await svc.migrateReviewLineActivation();
    for (const file of [wf, bf]) {
      for (const p of cachedTrainingPathsForPgn(file.pgnText)) {
        await svc.setReviewLineActivated(file.id, p.id, true);
      }
    }
    const folders = svc.getFolders();
    const files = svc.getAllFiles();
    const entries = listReviewPoolEntries(folders, files, {
      activation: openingReviewLineActivationStore.getSnapshot(),
    });
    const blackPicks = eligibleReviewLines(entries, { side: 'black' });
    const candidates = buildRevisionCandidates(blackPicks, new Map(), 'play');
    assert.ok(candidates.length >= 1);
    const plan = buildOpeningSessionPlan({
      strategy: 'intelligent',
      candidates,
      count: OPENING_SESSION_LENGTH_FREE,
      rng: () => 0.1,
      clock: fixedOpeningRevisionClock('2026-06-01T12:00:00.000Z'),
    });
    plan.exerciseMode = 'play';
    setOpeningSessionPlan(plan);
    setOpeningSessionScope({ side: 'black', folderIds: null });
    assert.equal(openingSessionHasScope(), true);

    // Drain soft plan.
    let guard = 0;
    while (guard++ < 200) {
      const pick = resolveNextReviewPick({ folders, files, exerciseMode: 'play', rng: () => 0.4 });
      if (!pick) break;
      assert.equal(pick.side, 'black', 'must never leak white after drain');
    }
    // Empty scoped pool must not expand.
    const after = resolveNextReviewPick({
      folders,
      files,
      exerciseMode: 'play',
      preferQueue: false,
      rng: () => 0.5,
    });
    if (after) assert.equal(after.side, 'black');
  });

  it('play vs recite recommendations use mode-pure due states', () => {
    const playDue = candidate({
      fileId: 'f',
      pathId: 'p',
      status: 'due',
      nextDueAtIso: '2026-01-01T00:00:00.000Z',
      scorePercent: 40,
      outcomeHistory: ['perfect'],
      exerciseMode: 'play',
    });
    const reciteFresh = candidate({
      fileId: 'f',
      pathId: 'p',
      status: 'new',
      scorePercent: null,
      exerciseMode: 'recite-line',
    });
    const playProg = buildIntelligentTrainingProgramme({
      candidates: [playDue],
      events: [],
      exerciseMode: 'play',
      clock: fixedOpeningRevisionClock('2026-06-01T00:00:00.000Z'),
      rng: () => 0,
    });
    const reciteProg = buildIntelligentTrainingProgramme({
      candidates: [reciteFresh],
      events: [],
      exerciseMode: 'recite-line',
      clock: fixedOpeningRevisionClock('2026-06-01T00:00:00.000Z'),
      rng: () => 0,
    });
    assert.equal(playProg.exerciseMode, 'play');
    assert.equal(reciteProg.exerciseMode, 'recite-line');
    assert.ok(playProg.exclusive.toReview >= 1);
    assert.equal(reciteProg.exclusive.toReview, 0);
    assert.ok(reciteProg.exclusive.toLearnActivated >= 1);
  });

  it('acquired but deactivated line is recognized in learning suggestions', () => {
    const ped = new Map<string, PedagogicalLineState>();
    const folders = [
      {
        id: 'fold',
        name: 'Test',
        side: 'white' as const,
        enabled: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    const files = [
      {
        id: 'file-x',
        folderId: 'fold',
        filename: 'x.pgn',
        displayName: 'Known line',
        pgnText: PGN,
        enabled: true,
        summary: { parseSucceeded: true },
        importedAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    const paths = cachedTrainingPathsForPgn(PGN);
    ped.set(`${files[0]!.id}:${paths[0]!.id}`, {
      fileId: files[0]!.id,
      pathId: paths[0]!.id,
      contentRevision: 0,
      state: 'acquired',
      limitedHistoricalData: false,
      independentRcaCount: 3,
      everAcquired: true,
      independentRcaNeeded: 0,
      presentations: [],
    });

    const suggestions = buildLearningSuggestions({
      folders: folders as never,
      files: files as never,
      activation: {
        version: 1,
        migratedAt: '2026-01-01T00:00:00.000Z',
        lines: {},
      },
      pedagogicalStates: ped,
      sessions: [],
      side: 'white',
    });
    assert.ok(
      suggestions.some((s) => s.kind === 'known-not-activated' && s.pathId === paths[0]!.id),
      JSON.stringify(suggestions),
    );
  });

  it('recent-folder suggestion opens folder without inventing a fileId', () => {
    const sessions: OpeningTrainingSession[] = [
      {
        id: 's1',
        exerciseMode: 'learn',
        trainingSide: 'black',
        status: 'completed',
        startedAtIso: '2026-05-01T10:00:00.000Z',
        endedAtIso: '2026-05-01T10:10:00.000Z',
        activeDurationMs: 600_000,
        fileIds: ['f1'],
        lineIds: ['p1'],
        expectedUserMoves: 1,
        presentedUserMoves: 1,
        resolvedUserMoves: 1,
        firstTryCorrect: 1,
        autonomousCorrect: 1,
        assistedCorrect: 0,
        wrongLegal: 0,
        technicalErrors: 0,
        hintsUsed: 0,
        revealedCount: 0,
        eventIds: [],
      },
    ];
    const folders = [
      {
        id: 'fold-recent',
        name: 'Sicilienne',
        side: 'black' as const,
        enabled: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    const files = [
      {
        id: 'f1',
        folderId: 'fold-recent',
        filename: 'a.pgn',
        displayName: 'Najdorf',
        pgnText: PGN,
        enabled: true,
        importedAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    const suggestions = buildLearningSuggestions({
      folders: folders as never,
      files: files as never,
      activation: null,
      pedagogicalStates: new Map(),
      sessions,
      side: 'black',
    });
    const recent = suggestions.find((s) => s.kind === 'recent-folder');
    assert.ok(recent);
    assert.equal(recent!.folderId, 'fold-recent');
    assert.equal(recent!.fileId, '');
  });

  it('frequent errors outside scope are excluded; line vs position units differ', () => {
    const inScope = candidate({
      fileId: 'in',
      pathId: 'p',
      folderId: 'fa',
      status: 'fragile',
      scorePercent: 30,
      outcomeHistory: ['assisted', 'assisted'],
    });
    const events: OpeningMoveAttemptEvent[] = [];
    for (let i = 0; i < 3; i += 1) {
      events.push(
        makeEvent({
          fileId: 'in',
          pathId: 'p',
          sessionId: `s-in-${i}`,
          plyIndex: 0,
          outcome: 'wrong-legal',
        }),
      );
      events.push(
        makeEvent({
          fileId: 'out',
          pathId: 'q',
          sessionId: `s-out-${i}`,
          plyIndex: 1,
          outcome: 'wrong-legal',
        }),
      );
    }
    const programme = buildIntelligentTrainingProgramme({
      candidates: [inScope],
      events,
      scope: { side: 'white', folderId: 'fa' },
      clock: fixedOpeningRevisionClock('2026-06-01T00:00:00.000Z'),
      rng: () => 0,
    });
    assert.equal(programme.overlap.frequentErrorLines >= 1, true);
    assert.equal(programme.overlap.frequentErrorPositions >= 1, true);
    // Out-of-scope line must not inflate FE.
    assert.ok(
      !programme.recommendations.some((r) => r.fileId === 'out'),
    );
  });

  it('first recommendation matches plan head (shared model)', () => {
    const overdue = candidate({
      fileId: 'f',
      pathId: 'head',
      status: 'due',
      nextDueAtIso: '2026-05-01T00:00:00.000Z',
      scorePercent: 40,
      outcomeHistory: ['perfect'],
    });
    const neu = candidate({ fileId: 'f', pathId: 'new', status: 'new' });
    const programme = buildIntelligentTrainingProgramme({
      candidates: [overdue, neu],
      events: [],
      clock: fixedOpeningRevisionClock('2026-06-01T00:00:00.000Z'),
      rng: () => 0.01,
    });
    assert.ok(programme.plan.items.length >= 1);
    assert.equal(programme.recommendations[0]!.fileId, programme.plan.items[0]!.candidate.fileId);
    assert.equal(programme.recommendations[0]!.pathId, programme.plan.items[0]!.candidate.pathId);
  });

  it('corpus 1000 / 5000 cold+warm timing smoke', () => {
    const makeCorpus = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        candidate({
          fileId: `f${i % 50}`,
          pathId: `p${i}`,
          folderId: `folder-${i % 20}`,
          status: i % 7 === 0 ? 'due' : i % 5 === 0 ? 'fragile' : 'learning',
          nextDueAtIso:
            i % 7 === 0
              ? '2026-05-01T00:00:00.000Z'
              : i % 11 === 0
                ? '2026-06-05T00:00:00.000Z'
                : null,
          scorePercent: i % 5 === 0 ? null : 50 + (i % 40),
          outcomeHistory: i % 5 === 0 ? [] : ['perfect', 'assisted'],
        }),
      );
    const clock = fixedOpeningRevisionClock('2026-06-01T12:00:00.000Z');
    const cold1k = makeCorpus(1000);
    const t0 = Date.now();
    const p1 = buildIntelligentTrainingProgramme({
      candidates: cold1k,
      events: [],
      clock,
      rng: () => 0.3,
    });
    const coldMs = Date.now() - t0;
    const t1 = Date.now();
    const p1b = buildIntelligentTrainingProgramme({
      candidates: cold1k,
      events: [],
      clock,
      rng: () => 0.3,
    });
    const warmMs = Date.now() - t1;
    assert.equal(p1.recommendations[0]?.pathId, p1b.recommendations[0]?.pathId);
    const cold5k = makeCorpus(5000);
    const t2 = Date.now();
    const p5 = buildIntelligentTrainingProgramme({
      candidates: cold5k,
      events: [],
      clock,
      rng: () => 0.2,
    });
    const cold5Ms = Date.now() - t2;
    assert.ok(p5.plan.items.length >= 1);
    // Soft budgets — catch pathological regressions, not micro-benchmarks.
    assert.ok(coldMs < 5_000, `1k cold ${coldMs}ms`);
    assert.ok(warmMs < 5_000, `1k warm ${warmMs}ms`);
    assert.ok(cold5Ms < 15_000, `5k cold ${cold5Ms}ms`);
    // eslint-disable-next-line no-console
    console.log(
      JSON.stringify({
        corpusTiming: { cold1kMs: coldMs, warm1kMs: warmMs, cold5kMs: cold5Ms },
      }),
    );
  });

  it('scoped empty pool never expands when session scope is bound', () => {
    setOpeningSessionPlan({
      strategy: 'intelligent',
      exerciseMode: 'play',
      items: [],
      requestedCount: 0,
      availableCount: 0,
      notes: ['empty-pool'],
    });
    setOpeningSessionScope({ side: 'black', folderIds: ['missing'] });
    const pick = resolveNextReviewPick({
      folders: svc.getFolders(),
      files: svc.getAllFiles(),
      exerciseMode: 'play',
    });
    assert.equal(pick, null);
  });
});
