/**
 * Recent lines + per-line progress projections (individual progress PR).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectRecentTrainedLines } from '../recentLines.ts';
import { buildOpeningLineProgressModel } from '../lineProgress.ts';
import type { OpeningStatsLineRow } from '../lines.ts';
import type { DashboardLineRef } from '../scope.ts';
import type { OpeningTrainingSession } from '../../openingStats/types.ts';
import { translate } from '../../i18n/messages.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');

function read(rel: string): string {
  return readFileSync(join(root, rel), 'utf8');
}

function row(
  partial: Partial<OpeningStatsLineRow> & Pick<OpeningStatsLineRow, 'fileId' | 'pathId' | 'displayName'>,
): OpeningStatsLineRow {
  return {
    folderId: 'f',
    folderName: 'Sicilienne',
    side: 'white',
    contentRevision: 1,
    scorePercent: 50,
    status: 'learning',
    nextDueAtIso: null,
    lastTrainedAtIso: '2026-12-03T10:00:00.000Z',
    completedSessions: 1,
    firstTryRate: 0.83,
    autonomousRate: 0.7,
    wrongLegal: 1,
    revealedCount: 0,
    hintsUsed: 0,
    evaluatedMoves: 6,
    masteryMode: 'review',
    ...partial,
  };
}

function session(partial: Partial<OpeningTrainingSession>): OpeningTrainingSession {
  return {
    id: 's1',
    exerciseMode: 'review',
    trainingSide: 'white',
    status: 'completed',
    startedAtIso: '2026-12-03T10:00:00.000Z',
    endedAtIso: '2026-12-03T10:05:00.000Z',
    activeDurationMs: 300_000,
    lineIds: ['p'],
    fileIds: ['f1'],
    expectedUserMoves: 6,
    presentedUserMoves: 6,
    resolvedUserMoves: 6,
    firstTryCorrect: 5,
    autonomousCorrect: 5,
    assistedCorrect: 0,
    wrongLegal: 1,
    technicalErrors: 0,
    hintsUsed: 0,
    revealedCount: 0,
    eventIds: [],
    ...partial,
  };
}

describe('selectRecentTrainedLines', () => {
  it('returns up to 5 distinct lines by last activity, not mastery', () => {
    const rows = [
      row({
        fileId: 'a',
        pathId: 'p1',
        displayName: 'Old',
        lastTrainedAtIso: '2026-11-01T00:00:00.000Z',
        scorePercent: 99,
      }),
      row({
        fileId: 'b',
        pathId: 'p2',
        displayName: 'Maróczy',
        lastTrainedAtIso: '2026-12-03T12:00:00.000Z',
        scorePercent: 40,
      }),
      row({
        fileId: 'c',
        pathId: 'p3',
        displayName: 'Never',
        lastTrainedAtIso: null,
        completedSessions: 0,
      }),
      row({
        fileId: 'b',
        pathId: 'p2',
        displayName: 'Maróczy dup',
        lastTrainedAtIso: '2026-12-03T11:00:00.000Z',
      }),
    ];
    const recent = selectRecentTrainedLines(rows, 5);
    assert.equal(recent.length, 2);
    assert.equal(recent[0]!.displayName, 'Maróczy');
    assert.equal(recent[1]!.displayName, 'Old');
  });
});

describe('buildOpeningLineProgressModel', () => {
  it('marks never-trained lines and never fakes 0% rates', () => {
    const line: DashboardLineRef = {
      fileId: 'f1',
      pathId: 'start|e4',
      folderId: 'fold',
      side: 'white',
      displayName: 'Test',
      folderName: 'Folder',
      pathSans: ['e4', 'e5'],
      contentRevision: 1,
      favorite: false,
      tags: [],
    };
    const model = buildOpeningLineProgressModel({
      line,
      sessions: [],
      events: [],
      masteryStates: new Map(),
    });
    assert.equal(model.progressTone, 'none');
    assert.equal(model.firstTryRate, null);
    assert.equal(model.autonomousRate, null);
    assert.equal(model.completedSessions, 0);
  });

  it('surfaces a first completed session without inventing a trend', () => {
    const line: DashboardLineRef = {
      fileId: 'f1',
      pathId: 'p',
      folderId: 'fold',
      side: 'white',
      displayName: 'Maróczy',
      folderName: 'Sicilienne',
      pathSans: ['e4', 'c5', 'Nf3'],
      contentRevision: 1,
      favorite: false,
      tags: [],
    };
    const model = buildOpeningLineProgressModel({
      line,
      sessions: [session({})],
      events: [],
      masteryStates: new Map(),
    });
    assert.ok(model.recentSessions.length >= 1);
    assert.equal(model.progressTone, 'first');
    assert.equal(model.lastFirstTryRate, 83);
  });

  it('reports up/down between two comparable sessions', () => {
    const line: DashboardLineRef = {
      fileId: 'f1',
      pathId: 'p',
      folderId: 'fold',
      side: 'white',
      displayName: 'Maróczy',
      folderName: 'Sicilienne',
      pathSans: ['e4', 'c5'],
      contentRevision: 1,
      favorite: false,
      tags: [],
    };
    const model = buildOpeningLineProgressModel({
      line,
      sessions: [
        session({
          id: 's2',
          startedAtIso: '2026-12-04T10:00:00.000Z',
          endedAtIso: '2026-12-04T10:05:00.000Z',
          firstTryCorrect: 6,
          wrongLegal: 0,
        }),
        session({
          id: 's1',
          startedAtIso: '2026-12-03T10:00:00.000Z',
          endedAtIso: '2026-12-03T10:05:00.000Z',
          firstTryCorrect: 3,
        }),
      ],
      events: [],
      masteryStates: new Map(),
    });
    assert.equal(model.progressTone, 'up');
    assert.ok((model.progressDeltaPoints ?? 0) > 0);
  });
});

describe('individual progress UI wiring', () => {
  it('exposes recent section, end-menu and repertoire deep links', () => {
    const stats = read('app/openings/stats.tsx');
    const line = read('app/openings/stats-line.tsx');
    const theory = read('components/openings/TheoryDecisionPanel.tsx');
    const continueScreen = read('app/openings/continue.tsx');
    const study = read('app/openings/study.tsx');
    const row = read('components/openings/OpeningLineMasteryRow.tsx');
    assert.match(stats, /RecentTrainedLinesSection/);
    assert.match(stats, /selectRecentTrainedLines/);
    assert.match(stats, /last-trained/);
    assert.match(stats, /useFocusEffect/);
    assert.match(stats, /filtersIdle/);
    assert.match(line, /buildOpeningLineProgressModel/);
    assert.match(line, /period: \{ kind: 'all' \}/);
    assert.match(theory, /viewLineProgress/);
    assert.match(continueScreen, /viewLineProgress|recite-view-line-progress/);
    assert.match(study, /onOpenStats/);
    assert.match(row, /lineProgressOpenStats/);
  });

  it('keeps FR/EN progress copy', () => {
    assert.match(translate('fr', 'openings.statsRecentTrained'), /Dernières lignes/);
    assert.match(translate('en', 'openings.viewLineProgress'), /progress/i);
    assert.match(translate('fr', 'openings.lineProgressFirst'), /Premier entraînement/);
    assert.match(translate('fr', 'openings.lineProgressOpenStats'), /Stats/);
  });
});
