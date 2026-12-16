import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  reconstructSharedOpeningMastery,
  adaptiveStateKey,
  SHARED_OPENING_MODE,
} from '../../openingRevision/reconstruct.ts';
import { qualifyOpeningSession } from '../../openingRevision/qualify.ts';
import { sessionSliceForLine } from '../../openingPedagogy/qualifyPresentation.ts';
import { buildOpeningSessionPlan } from '../../openingRevision/select.ts';
import { fixedOpeningRevisionClock } from '../../openingRevision/clock.ts';
import {
  groupRepertoireDuplicates,
  describeComparablePgn,
} from '../../openingTree/compareRepertoireDuplicates.ts';
import type {
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../../openingStats/types.ts';
import type {
  RepertoireFolder,
  StoredPgnFile,
} from '../../repertoire/storage/types.ts';
import { EclipseFocusTokens } from '../../../constants/eclipseFocusTokens.ts';

const clock = fixedOpeningRevisionClock('2026-01-02T14:00:00.000Z');
const firstAt = '2026-01-01T12:00:00.000Z';
const secondAt = '2026-01-02T13:00:00.000Z';
type Mode = 'play' | 'recite-line' | 'review';

function attempt(id: string, exerciseMode: Mode, at = firstAt, fileId = 'f') {
  const session: OpeningTrainingSession = {
    id,
    exerciseMode,
    trainingSide: 'white',
    status: 'completed',
    startedAtIso: at,
    endedAtIso: at,
    activeDurationMs: 2000,
    fileIds: [fileId],
    lineIds: ['p'],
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
    eventIds: [`e-${id}`],
  };
  const event: OpeningMoveAttemptEvent = {
    id: `e-${id}`,
    sessionId: id,
    exerciseMode,
    trainingSide: 'white',
    line: {
      fileId,
      pathId: 'p',
      contentRevision: 0,
      chessFingerprint: null,
      side: 'white',
    },
    plyIndex: 0,
    fenBefore: null,
    expectedSan: 'e4',
    proposedSan: 'e4',
    attemptsOnPly: 1,
    wrongCountOnPly: 0,
    firstTrySuccess: true,
    autonomousSuccess: true,
    assisted: false,
    revealed: false,
    hintUsed: false,
    responseTimeMs: null,
    outcome: 'correct-first-try',
    atMs: Date.parse(at),
    atIso: at,
  };
  return { session, event };
}

for (const firstMode of ['play', 'recite-line'] as const) {
  test(`shared SRS replays ${firstMode} and the other mode chronologically, once per attempt`, () => {
    const a = attempt('one', firstMode);
    const other = firstMode === 'play' ? 'recite-line' : 'play';
    const b = attempt('two', other, secondAt);
    const key = adaptiveStateKey('f', 'p', SHARED_OPENING_MODE, 0);
    const first = reconstructSharedOpeningMastery({
      sessions: [a.session],
      events: [a.event],
      clock,
    });
    assert.equal(first.get(key)?.nextDueAtIso, '2026-01-02T12:00:00.000Z');
    const input = {
      sessions: [b.session, a.session, b.session],
      events: [b.event, a.event, b.event],
      clock,
    };
    const combined = reconstructSharedOpeningMastery(input);
    assert.equal(combined.size, 1);
    assert.equal(combined.get(key)?.independentSuccessCount, 2);
    assert.equal(combined.get(key)?.nextDueAtIso, '2026-01-05T13:00:00.000Z');
    assert.deepEqual(combined, reconstructSharedOpeningMastery(input));
    assert.equal(b.session.exerciseMode, other);
    const early = attempt('early', other, '2026-01-01T19:00:00.000Z');
    const repeated = reconstructSharedOpeningMastery({
      sessions: [a.session, early.session],
      events: [a.event, early.event],
      clock,
    });
    assert.equal(repeated.get(key)?.independentSuccessCount, 1);
    assert.equal(repeated.get(key)?.nextDueAtIso, first.get(key)?.nextDueAtIso);
  });
}

test('legacy and partial data do not manufacture independent practice', () => {
  const coarsePlay = attempt('coarse', 'play').session;
  const interrupted = {
    ...attempt('interrupted', 'recite-line').session,
    status: 'interrupted' as const,
  };
  // Multi-line without per-line ply events must not inherit session aggregates.
  const multiNoEvents = {
    ...attempt('multi-empty', 'review').session,
    lineIds: ['p', 'other'],
    eventIds: [],
  };
  const states = reconstructSharedOpeningMastery({
    sessions: [coarsePlay, interrupted, multiNoEvents],
    events: [],
    clock,
  });
  for (const state of states.values()) {
    assert.equal(state.independentSuccessCount, 0);
  }
  assert.equal(coarsePlay.exerciseMode, 'play');
});

test('multi-line session with per-line ply evidence keeps demonstrated perfect', () => {
  const multi = {
    ...attempt('multi', 'review').session,
    lineIds: ['p', 'other'],
  };
  const key = adaptiveStateKey('f', 'p', SHARED_OPENING_MODE, 0);
  const states = reconstructSharedOpeningMastery({
    sessions: [multi],
    events: [attempt('multi', 'review').event],
    clock,
  });
  assert.equal(states.size, 1);
  assert.equal(states.get(key)?.independentSuccessCount, 1);
  assert.deepEqual(states.get(key)?.outcomeHistory, ['perfect']);
});

test('multi-line partial plies (2/10) never invent a perfect SRS credit', () => {
  const at = firstAt;
  const session: OpeningTrainingSession = {
    id: 'partial-10',
    exerciseMode: 'review',
    trainingSide: 'white',
    status: 'completed',
    startedAtIso: at,
    endedAtIso: at,
    activeDurationMs: 8000,
    fileIds: ['f', 'f'],
    lineIds: ['long', 'other'],
    // Session expected reflects a long line (10 user moves) plus a sibling.
    expectedUserMoves: 12,
    presentedUserMoves: 2,
    resolvedUserMoves: 2,
    firstTryCorrect: 2,
    autonomousCorrect: 2,
    assistedCorrect: 0,
    wrongLegal: 0,
    technicalErrors: 0,
    hintsUsed: 0,
    revealedCount: 0,
    eventIds: ['e-partial-0', 'e-partial-1'],
  };
  const events: OpeningMoveAttemptEvent[] = [0, 1].map((ply) => ({
    id: `e-partial-${ply}`,
    sessionId: 'partial-10',
    exerciseMode: 'review' as const,
    trainingSide: 'white' as const,
    line: {
      fileId: 'f',
      pathId: 'long',
      contentRevision: 0,
      chessFingerprint: null,
      side: 'white' as const,
    },
    plyIndex: ply * 2,
    fenBefore: null,
    expectedSan: ply === 0 ? 'e4' : 'Nf3',
    proposedSan: ply === 0 ? 'e4' : 'Nf3',
    attemptsOnPly: 1,
    wrongCountOnPly: 0,
    firstTrySuccess: true,
    autonomousSuccess: true,
    assisted: false,
    revealed: false,
    hintUsed: false,
    responseTimeMs: null,
    outcome: 'correct-first-try' as const,
    atMs: Date.parse(at) + ply,
    atIso: at,
  }));

  const scoped = sessionSliceForLine({
    session,
    events,
    allSessionEvents: events,
  });
  // Must not collapse expected to the two presented plies.
  assert.ok(scoped.expectedUserMoves > scoped.resolvedUserMoves);
  assert.equal(qualifyOpeningSession({ session: scoped, hasPlyEvents: true }), 'incomplete');

  const key = adaptiveStateKey('f', 'long', SHARED_OPENING_MODE, 0);
  const states = reconstructSharedOpeningMastery({
    sessions: [session],
    events,
    clock,
  });
  assert.equal(states.get(key)?.independentSuccessCount, 0);
  assert.deepEqual(states.get(key)?.outcomeHistory, ['incomplete']);
});

test('multi-line balanced completion still credits perfect when session expected matches', () => {
  const at = firstAt;
  const session: OpeningTrainingSession = {
    ...attempt('balanced', 'review').session,
    id: 'balanced',
    fileIds: ['f', 'f', 'f'],
    lineIds: ['a', 'b', 'c'],
    expectedUserMoves: 6,
    presentedUserMoves: 6,
    resolvedUserMoves: 6,
    firstTryCorrect: 6,
    autonomousCorrect: 6,
    eventIds: ['ba0', 'ba1', 'bb0', 'bb1', 'bc0', 'bc1'],
  };
  const events: OpeningMoveAttemptEvent[] = (['a', 'b', 'c'] as const).flatMap((pathId) =>
    [0, 1].map((ply) => ({
      ...attempt('balanced', 'review').event,
      id: `b${pathId}${ply}`,
      sessionId: 'balanced',
      line: {
        fileId: 'f',
        pathId,
        contentRevision: 0,
        chessFingerprint: null,
        side: 'white' as const,
      },
      plyIndex: ply * 2,
      atMs: Date.parse(at) + ply,
      atIso: at,
    })),
  );
  const key = adaptiveStateKey('f', 'a', SHARED_OPENING_MODE, 0);
  const states = reconstructSharedOpeningMastery({ sessions: [session], events, clock });
  assert.equal(states.get(key)?.independentSuccessCount, 1);
  assert.deepEqual(states.get(key)?.outcomeHistory, ['perfect']);
});

test('variant change mid-session: partial new line gets no perfect; early perfect is partial SRS', () => {
  const dueClock = fixedOpeningRevisionClock('2026-01-03T12:00:00.000Z');
  // First establish a due ladder with a single-line perfect.
  const first = attempt('ladder', 'play', firstAt);
  const key = adaptiveStateKey('f', 'p', SHARED_OPENING_MODE, 0);
  const afterFirst = reconstructSharedOpeningMastery({
    sessions: [first.session],
    events: [first.event],
    clock: dueClock,
  });
  assert.equal(afterFirst.get(key)?.independentSuccessCount, 1);

  // Early second perfect (before due) must not add an independent success.
  const early = attempt('early-perfect', 'play', '2026-01-01T18:00:00.000Z');
  const afterEarly = reconstructSharedOpeningMastery({
    sessions: [first.session, early.session],
    events: [first.event, early.event],
    clock: dueClock,
  });
  assert.equal(afterEarly.get(key)?.independentSuccessCount, 1);
  assert.equal(afterEarly.get(key)?.nextDueAtIso, afterFirst.get(key)?.nextDueAtIso);

  // Bifurcation / variant change: multi-line play with only 2 of 10 plies on the new path.
  const variantAt = secondAt;
  const variantSession: OpeningTrainingSession = {
    id: 'variant-switch',
    exerciseMode: 'play',
    trainingSide: 'white',
    status: 'completed',
    startedAtIso: variantAt,
    endedAtIso: variantAt,
    activeDurationMs: 5000,
    fileIds: ['f', 'f'],
    lineIds: ['old-variant', 'new-variant'],
    expectedUserMoves: 10,
    presentedUserMoves: 2,
    resolvedUserMoves: 2,
    firstTryCorrect: 2,
    autonomousCorrect: 2,
    assistedCorrect: 0,
    wrongLegal: 0,
    technicalErrors: 0,
    hintsUsed: 0,
    revealedCount: 0,
    bifurcation: { creditMode: 'from-join' },
    eventIds: ['v0', 'v1'],
  };
  const variantEvents: OpeningMoveAttemptEvent[] = [0, 1].map((ply) => ({
    id: `v${ply}`,
    sessionId: 'variant-switch',
    exerciseMode: 'play' as const,
    trainingSide: 'white' as const,
    line: {
      fileId: 'f',
      pathId: 'new-variant',
      contentRevision: 0,
      chessFingerprint: null,
      side: 'white' as const,
    },
    plyIndex: ply * 2,
    fenBefore: null,
    expectedSan: 'd4',
    proposedSan: 'd4',
    attemptsOnPly: 1,
    wrongCountOnPly: 0,
    firstTrySuccess: true,
    autonomousSuccess: true,
    assisted: false,
    revealed: false,
    hintUsed: false,
    responseTimeMs: null,
    outcome: 'correct-first-try' as const,
    atMs: Date.parse(variantAt) + ply,
    atIso: variantAt,
  }));
  const variantKey = adaptiveStateKey('f', 'new-variant', SHARED_OPENING_MODE, 0);
  const afterVariant = reconstructSharedOpeningMastery({
    sessions: [variantSession],
    events: variantEvents,
    clock,
  });
  assert.equal(afterVariant.get(variantKey)?.independentSuccessCount, 0);
  assert.deepEqual(afterVariant.get(variantKey)?.outcomeHistory, ['incomplete']);
});

test('shared projection and unchanged planner scale to 1 000 and 5 000 lines', () => {
  for (const size of [1000, 5000]) {
    const rows = Array.from({ length: size }, (_, i) =>
      attempt(String(i), i % 2 ? 'play' : 'recite-line', firstAt, `f-${i}`),
    );
    const start = performance.now();
    const states = reconstructSharedOpeningMastery({
      sessions: rows.map((row) => row.session),
      events: rows.map((row) => row.event),
      clock,
    });
    const candidates = [...states.values()].map((state) => ({
      fileId: state.fileId,
      pathId: state.pathId,
      folderId: 'folder',
      side: 'white' as const,
      contentRevision: state.contentRevision,
      displayName: state.fileId,
      pathSans: ['e4'],
      state,
    }));
    const plan = () =>
      buildOpeningSessionPlan({
        candidates,
        strategy: 'intelligent',
        count: 0,
        clock,
        rng: () => 0.42,
      });
    assert.equal(states.size, size);
    assert.deepEqual(
      plan().items.map((item) => item.candidate.fileId),
      plan().items.map((item) => item.candidate.fileId),
    );
    console.log(
      `Lot 12D projection + 2 plans · ${size} lignes · ${Math.round(performance.now() - start)} ms`,
    );
  }
});

const folder = {
  id: 'folder',
  name: 'Italienne',
  side: 'white',
} as RepertoireFolder;
const pgn = (id: string, pgnText: string) =>
  ({
    id,
    folderId: folder.id,
    filename: `${id}.pgn`,
    pgnText,
  }) as StoredPgnFile;
test('duplicate grouping preserves distinct comments, variants, marks and names', () => {
  const base = pgn('a', '1. e4 {plan} e5 2. Nf3 *');
  const copy = pgn('b', base.pgnText);
  assert.equal(
    groupRepertoireDuplicates([base, copy], [folder])[0]?.kind,
    'exact',
  );
  const edit = pgn(
    'c',
    '1. e4 {autre plan [%cal Ge2e4]} e5 (1... c5) 2. Nf3 *',
  );
  const group = groupRepertoireDuplicates([base, copy, edit], [folder])[0];
  assert.equal(group?.kind, 'similar');
  assert.deepEqual(
    group?.files.map((file) => file.id),
    ['a', 'b', 'c'],
  );
  const comparison = describeComparablePgn(edit.pgnText);
  assert.equal(comparison.variations.length, 1);
  assert.equal(comparison.comments.length, 1);
  assert.equal(comparison.annotations.length, 1);
  assert.equal(
    groupRepertoireDuplicates([base, pgn('d', '1. d4 d5 *')], [folder]).length,
    0,
  );
});

test('V2 uses its scoped palette and keeps gold selection above the semantic fill in both views', () => {
  assert.equal(EclipseFocusTokens.color.background, '#1C3045');
  assert.equal(EclipseFocusTokens.color.primary, '#E4B360');
  for (const name of ['Graphic', 'Vertical']) {
    const source = readFileSync(fileURLToPath(new URL(`../../../components/openings/tree/OpeningTree${name}.tsx`, import.meta.url).href), 'utf8');
    assert.match(source, /backgroundColor: tint\s*\? tint/);
    assert.match(source, /borderWidth: (?:node\.)?isActive/);
  }
});

test('a cross-month interrupted flush cannot replace the completed copy', () => {
  const complete = attempt('same', 'play', secondAt);
  const interrupted = {
    ...complete.session,
    status: 'interrupted' as const,
    endedAtIso: firstAt,
  };
  const states = reconstructSharedOpeningMastery({
    sessions: [interrupted, complete.session, interrupted],
    events: [complete.event],
    clock,
  });
  assert.equal([...states.values()][0]?.independentSuccessCount, 1);
});

test('catalog separates network, server, expiry, empty and signed-out states', async (t) => {
  const { SupabaseCommunityRemote } =
    await import('../../communityRepertoires/SupabaseCommunityRemote.ts');
  const oldUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const oldKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://fixture.invalid';
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'fixture-anon';
  t.after(() => {
    if (oldUrl === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL;
    else process.env.EXPO_PUBLIC_SUPABASE_URL = oldUrl;
    if (oldKey === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = oldKey;
  });

  let token: string | null = 'fixture-user';
  let owner = 'owner-a';
  let refresh = 0;
  let status = 503;
  let body = 'unavailable';
  let offline = false;
  let swap = false;
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => {
    if (offline) throw new Error('network down');
    return new Response(body, { status });
  });
  const adapter = new SupabaseCommunityRemote({
    token: () => token,
    ownerId: () => owner,
    refreshSession: async () => {
      refresh += 1;
      if (swap) owner = 'owner-b';
      return true;
    },
  });
  const query = { limit: 30, offset: 0, sort: 'popular' as const };
  assert.equal((await adapter.loadCatalog(query)).kind, 'server-error');
  offline = true;
  assert.equal((await adapter.loadCatalog(query)).kind, 'offline');
  offline = false;
  body = '[]';
  status = 200;
  assert.equal((await adapter.loadCatalog(query)).kind, 'empty');
  body = 'JWT expired';
  status = 401;
  assert.equal((await adapter.loadCatalog(query)).kind, 'session-expired');
  assert.equal(refresh, 1);
  const previousCalls = fetchMock.mock.callCount();
  swap = true;
  assert.equal((await adapter.loadCatalog(query)).kind, 'session-expired');
  assert.equal(fetchMock.mock.callCount(), previousCalls + 1);
  token = null;
  assert.equal((await adapter.loadCatalog(query)).kind, 'not-signed-in');
});

test('duplicate operations preserve identity and touch only the selected file after reload', async () => {
  const { MemoryKeyValueStorage } =
    await import('../../storage/KeyValueStorage.ts');
  const { CLOUD_ACTIVE_USER_KEY } = await import('../../cloud/syncableKeys.ts');
  const { RepertoireService } =
    await import('../../repertoire/RepertoireService.ts');
  const { AsyncStorageRepertoireStorage } =
    await import('../../repertoire/storage/AsyncStorageRepertoireStorage.ts');
  const { OpeningStatsStore } =
    await import('../../openingStats/OpeningStatsStore.ts');
  const storage = new MemoryKeyValueStorage();
  await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'demo-owner');
  const library = new RepertoireService(
    new AsyncStorageRepertoireStorage(storage),
  );
  const created = await library.createFolder('Préparation', 'white', true);
  const a = await library.importPgn(
    created.id,
    'base.pgn',
    '1. e4 e5 *',
    'Base',
  );
  const b = await library.importPgn(
    created.id,
    'copie.pgn',
    '1. e4 e5 *',
    'Copie',
  );
  const ledger = new OpeningStatsStore(storage);
  const recorded = attempt('preserved-session', 'recite-line', firstAt, a.id);
  await ledger.appendSession(recorded.session, [recorded.event]);

  await library.renamePgnDisplayName(a.id, 'Base renommée');
  assert.equal(
    groupRepertoireDuplicates(library.getAllFiles(), library.getFolders())[0]
      ?.kind,
    'exact',
  );
  await library.deletePgn(b.id);
  const reloaded = new RepertoireService(
    new AsyncStorageRepertoireStorage(storage),
  );
  await reloaded.ensureLoaded();
  assert.equal(reloaded.getFile(a.id)?.displayName, 'Base renommée');
  assert.equal(reloaded.getFile(b.id), null);
  const after = await new OpeningStatsStore(storage).loadAll();
  assert.equal(
    after.sessions.find((row) => row.id === 'preserved-session')?.fileIds[0],
    a.id,
  );
});
