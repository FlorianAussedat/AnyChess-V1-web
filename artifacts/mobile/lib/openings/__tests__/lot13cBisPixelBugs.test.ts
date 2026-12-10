/**
 * Lot 13C bis — Pixel vc25 blocking-bug regressions.
 * Levels: unit + wiring (not Android native / Node memory as Android proof).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import {
  OPENING_TREE_GLOBAL_OVERVIEW_SOFT_NODE_LIMIT,
  OPENING_TREE_GLOBAL_SOFT_NODE_LIMIT,
} from '../../openingTree/visibility.ts';
import {
  buildExerciseResultDistribution,
  buildPerfectAttemptRateFromCategories,
  buildUnaidedAttemptRate,
  classifyExerciseResult,
  type ExerciseResultCategory,
} from '../../openingPedagogy/exerciseOutcome.ts';
import {
  expandExerciseAttempts,
  plainPathIdFromSessionLineId,
} from '../../openingPedagogy/exerciseAttempts.ts';
import { playAttemptToStatsRecords } from '../../openingStats/fromPlay.ts';
import type { OpeningTrainingSession } from '../../openingStats/types.ts';
import { openCourseLineInAnalyzer } from '../../openingExerciseNav/courseAnalyzer.ts';
import { buildStudyEndActions } from '../../openingExerciseNav/endActions.ts';
import {
  ANALYZER_DRAFT_HANDOFF,
  __resetParkedAnalyzerDraftForTests,
  peekParkedAnalyzerDraft,
} from '../../gameLibrary/parkedAnalyzerDraft.ts';
import { GameLibraryStore } from '../../gameLibrary/GameLibraryStore.ts';
import { UNFILED_GAME_FOLDER_ID } from '../../gameLibrary/unfiledFolder.ts';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

function session(
  partial: Partial<OpeningTrainingSession> & Pick<OpeningTrainingSession, 'id'>,
): OpeningTrainingSession {
  return {
    fileId: 'f1',
    pathId: 'p1',
    contentRevision: 0,
    exerciseMode: 'play',
    side: 'white',
    status: 'completed',
    startedAtIso: '2026-01-01T00:00:00.000Z',
    endedAtIso: '2026-01-01T00:01:00.000Z',
    activeDurationMs: 60_000,
    lineIds: ['p1'],
    fileIds: ['f1'],
    expectedUserMoves: 4,
    presentedUserMoves: 4,
    resolvedUserMoves: 4,
    firstTryCorrect: 4,
    autonomousCorrect: 4,
    wrongLegal: 0,
    technicalErrors: 0,
    hintsUsed: 0,
    revealedCount: 0,
    assistedCorrect: 0,
    feeling: null,
    fullSolutionRequested: false,
    bifurcation: null,
    eventIds: [],
    ...partial,
  };
}

describe('Lot 13C bis — tree resource soft caps', () => {
  it('keeps React shell soft caps well below the historical 6000', () => {
    assert.ok(OPENING_TREE_GLOBAL_SOFT_NODE_LIMIT <= 500);
    assert.ok(OPENING_TREE_GLOBAL_OVERVIEW_SOFT_NODE_LIMIT <= 150);
    assert.ok(
      OPENING_TREE_GLOBAL_OVERVIEW_SOFT_NODE_LIMIT <
        OPENING_TREE_GLOBAL_SOFT_NODE_LIMIT,
    );
  });

  it('graphic uses viewport-local world window + overview dots', () => {
    const graphic = read('components/openings/tree/OpeningTreeGraphic.tsx');
    assert.match(graphic, /ANDROID_SAFE_WORLD_EDGE\s*=\s*2048/);
    assert.match(graphic, /worldWindow/);
    assert.match(graphic, /overviewMode/);
    assert.match(graphic, /nodeOverview/);
    assert.match(graphic, /hideMasteryCaptions/);
    assert.match(graphic, /nodeCaptions/);
  });

  it('difficulty mode does not display mastery averageScore as error %', () => {
    const tree = read('app/openings/tree.tsx');
    assert.match(tree, /difficultyCaptions/);
    assert.match(tree, /firstTryErrorRate\(perf\)/);
    assert.match(tree, /hideMasteryCaptions/);
    assert.doesNotMatch(tree, /hideMasteryCaptions=\{readingMode !== 'standard'\}/);
    assert.doesNotMatch(tree, /Math\.round\(100 \* \(.*averageScore/s);
  });
});

describe('Lot 13C bis — import persistence + navigation', () => {
  it('persists PGN into unfiled and survives reload', async () => {
    const store = new GameLibraryStore(new MemoryKeyValueStorage());
    const pgn = `[Event "T"]\n[White "A"]\n[Black "B"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 1-0`;
    const result = await store.importPgnText(pgn, 'sample.pgn');
    assert.equal(result.imported.length, 1);
    const id = result.imported[0]!.id;
    assert.equal(result.imported[0]!.folderId, UNFILED_GAME_FOLDER_ID);
    store.discardCachedSnapshot();
    const again = await store.getSnapshot();
    assert.ok(again.games.some((g) => g.id === id));
    const inUnfiled = await store.listGames(UNFILED_GAME_FOLDER_ID);
    assert.ok(inUnfiled.some((g) => g.id === id));
    const atRoot = await store.listGames(null);
    assert.equal(atRoot.length, 0);
  });

  it('wires multi-import navigation into À classer, not empty root', () => {
    const importUi = read('components/library/PersonalGameImport.tsx');
    const parties = read('app/parties/index.tsx');
    assert.match(importUi, /UNFILED_GAME_FOLDER_ID/);
    assert.match(importUi, /folder:\s*UNFILED_GAME_FOLDER_ID/);
    assert.match(importUi, /persistPgnImportVerified/);
    assert.match(importUi, /verifiedIds/);
    assert.match(parties, /folderParam/);
    assert.match(parties, /highlightParam/);
    assert.match(parties, /useFocusEffect/);
  });
});

describe('Lot 13C bis — analyze from course', () => {
  it('falls back to parked draft when library import cannot open', async () => {
    __resetParkedAnalyzerDraftForTests();
    const pgn = `[Event "Course"]\n[White "W"]\n[Black "B"]\n\n1. e4 e5 *`;
    const failingStore = {
      importPgnText: async () => {
        throw new Error('persist failed');
      },
      getSnapshot: async () => ({ version: 2, folders: [], games: [], syncDeletedIds: [] }),
    } as unknown as GameLibraryStore;

    const opened = await openCourseLineInAnalyzer({
      pgnText: pgn,
      displayName: 'Course',
      store: failingStore,
    });
    assert.ok(opened);
    assert.equal(opened!.href.params.draft, ANALYZER_DRAFT_HANDOFF);
    assert.equal(opened!.href.params.tab, 'analysis');
    const parked = peekParkedAnalyzerDraft();
    assert.ok(parked?.pgnText?.includes('1. e4'));
    __resetParkedAnalyzerDraftForTests();
  });

  it('study screen surfaces analyze failures instead of silent return', () => {
    const study = read('app/openings/study.tsx');
    assert.match(study, /opening-study-analyze/);
    assert.match(study, /presentAppDialog/);
    assert.match(study, /openCourseLineInAnalyzer/);
  });
});

describe('Lot 13C bis — final comment non-blocking', () => {
  it('uses inline FinalLineCommentCard in Play and Réciter', () => {
    const card = read('components/openings/FinalLineCommentCard.tsx');
    const play = read('components/OpeningGameScreen.tsx');
    const recite = read('components/openings/ReciteEndPanel.tsx');
    assert.match(card, /final-line-comment-card/);
    assert.match(card, /finalCommentExpand/);
    assert.doesNotMatch(card, /Modal/);
    assert.match(play, /FinalLineCommentCard/);
    assert.doesNotMatch(play, /presentPgnCommentDialog/);
    assert.match(recite, /FinalLineCommentCard/);
  });
});

describe('Lot 13C bis — Play stats attribution (hint / lineIds)', () => {
  it('emits assisted ply events and keeps a single plain pathId', () => {
    const records = playAttemptToStatsRecords({
      snapshot: {
        userMovesToFind: 2,
        errorMoveCount: 0,
        revealedMoveCount: 0,
        hintsUsed: 1,
        revealedContinuation: false,
        isSuccess: false,
        errorPlies: [],
        revealedPlies: [],
        hintPlies: [0],
        errorProposedSans: {},
      },
      fileId: 'f',
      pathId: 'p',
      pathSans: ['e4', 'e5', 'Nf3'],
      trainingSide: 'white',
      sessionId: 'play-hint',
      status: 'completed',
      bifurcation: {
        startedLineKey: 'f:p',
        activeLineKey: 'f:p',
        partialLineKeys: ['f:p'],
      },
    });
    assert.ok(records);
    assert.deepEqual(records!.session.lineIds, ['p']);
    assert.equal(records!.session.hintsUsed, 1);
    const assisted = records!.events.find((e) => e.hintUsed);
    assert.ok(assisted);
    assert.equal(assisted!.outcome, 'correct-assisted');
    const attempts = expandExerciseAttempts({
      sessions: [records!.session],
      events: records!.events,
    });
    assert.equal(attempts.length, 1);
    assert.equal(attempts[0]!.resultCategory, 'assisted');
    assert.equal(attempts[0]!.unaided, false);
  });

  it('normalizes legacy composite lineIds at read time', () => {
    assert.equal(plainPathIdFromSessionLineId('f:p', 'f'), 'p');
    const legacy = session({
      id: 'legacy',
      lineIds: ['f:p', 'p'],
      fileIds: ['f'],
      hintsUsed: 1,
      assistedCorrect: 1,
      expectedUserMoves: 4,
      presentedUserMoves: 4,
      resolvedUserMoves: 4,
    });
    const attempts = expandExerciseAttempts({
      sessions: [legacy],
      events: [],
      modes: ['play'],
    });
    // No ply events + requirePlyDetail → not inventing perfect; hints keep assisted.
    assert.equal(attempts.length, 1);
    assert.equal(attempts[0]!.pathId, 'p');
    assert.equal(attempts[0]!.resultCategory, 'assisted');
  });

  it('study end actions include analyze-game for Play', () => {
    assert.ok(
      buildStudyEndActions({ mode: 'play', hasOtherVariant: false }).some(
        (a) => a.id === 'analyze-game',
      ),
    );
  });
});

describe('Lot 13C bis — exercise quality scenarios (independent expected)', () => {
  const cases: Array<{
    name: string;
    input: Parameters<typeof classifyExerciseResult>[0];
    category: ExerciseResultCategory | null;
  }> = [
    {
      name: 'perfect',
      input: { session: session({ id: 'p' }), requirePlyDetail: true, hasPlyEvents: true },
      category: 'perfect',
    },
    {
      name: 'one corrected error',
      input: {
        session: session({ id: 'c1', wrongLegal: 1 }),
        requirePlyDetail: true,
        hasPlyEvents: true,
      },
      category: 'corrected',
    },
    {
      name: 'several corrected errors',
      input: {
        session: session({ id: 'c2', wrongLegal: 3 }),
        requirePlyDetail: true,
        hasPlyEvents: true,
      },
      category: 'corrected',
    },
    {
      name: 'one hint',
      input: {
        session: session({ id: 'h1', hintsUsed: 1 }),
        requirePlyDetail: true,
        hasPlyEvents: true,
      },
      category: 'assisted',
    },
    {
      name: 'several hints',
      input: {
        session: session({ id: 'h2', hintsUsed: 3 }),
        requirePlyDetail: true,
        hasPlyEvents: true,
      },
      category: 'assisted',
    },
    {
      name: 'error and hint',
      input: {
        session: session({ id: 'eh', wrongLegal: 1, hintsUsed: 1 }),
        requirePlyDetail: true,
        hasPlyEvents: true,
      },
      category: 'assisted',
    },
    {
      name: 'move reveal',
      input: {
        session: session({ id: 'rm', revealedCount: 1 }),
        requirePlyDetail: true,
        hasPlyEvents: true,
      },
      category: 'revealed',
    },
    {
      name: 'line reveal',
      input: {
        session: session({ id: 'rl', revealedCount: 4 }),
        requirePlyDetail: true,
        hasPlyEvents: true,
      },
      category: 'revealed',
    },
    {
      name: 'interrupt',
      input: {
        session: session({
          id: 'i1',
          status: 'interrupted',
          resolvedUserMoves: 2,
          presentedUserMoves: 2,
        }),
        requirePlyDetail: true,
        hasPlyEvents: true,
      },
      category: null,
    },
    {
      name: 'interrupt after reveal',
      input: {
        session: session({
          id: 'ir',
          status: 'interrupted',
          revealedCount: 1,
          resolvedUserMoves: 1,
          presentedUserMoves: 1,
        }),
        requirePlyDetail: true,
        hasPlyEvents: true,
      },
      category: null,
    },
    {
      name: 'partial variant change (incomplete resolve)',
      input: {
        session: session({
          id: 'pv',
          resolvedUserMoves: 1,
          presentedUserMoves: 1,
          expectedUserMoves: 6,
        }),
        requirePlyDetail: true,
        hasPlyEvents: true,
      },
      category: null,
    },
    {
      name: 'immediate retry perfect',
      input: {
        session: session({ id: 'retry' }),
        requirePlyDetail: true,
        hasPlyEvents: true,
      },
      category: 'perfect',
    },
  ];

  for (const c of cases) {
    it(c.name, () => {
      const out = classifyExerciseResult(c.input);
      assert.equal(out.category, c.category);
      if (c.category == null) {
        assert.equal(out.evaluableCompleted, false);
      } else {
        assert.equal(out.evaluableCompleted, true);
      }
    });
  }

  it('exclusive distribution: 1p + 1c + 1a + 1r = 4 evaluable, unaided 50%, perfect 25%', () => {
    const categories: ExerciseResultCategory[] = [
      'perfect',
      'corrected',
      'assisted',
      'revealed',
    ];
    const dist = buildExerciseResultDistribution(categories);
    assert.deepEqual(
      {
        perfect: dist.perfect,
        corrected: dist.corrected,
        assisted: dist.assisted,
        revealed: dist.revealed,
        total: dist.totalEvaluable,
      },
      { perfect: 1, corrected: 1, assisted: 1, revealed: 1, total: 4 },
    );
    const unaided = buildUnaidedAttemptRate({ categories });
    const perfect = buildPerfectAttemptRateFromCategories({ categories });
    assert.equal(unaided.rate, 0.5);
    assert.equal(perfect.rate, 0.25);
    assert.notEqual(unaided.rate, perfect.rate);
  });

  it('never shows invented 100% when denominator is empty', () => {
    const unaided = buildUnaidedAttemptRate({ categories: [] });
    const perfect = buildPerfectAttemptRateFromCategories({ categories: [] });
    assert.equal(unaided.rate, null);
    assert.equal(perfect.rate, null);
  });
});
