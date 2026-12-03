/**
 * Contracts: temporary Stockfish exploration must preserve the opening exercise
 * and restore to the position before the wrong move (Review-as-Play + Recite).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');

function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

describe('OpeningOpponent exercise resume ply', () => {
  it('stores resume ply on player-deviation → engine and clears it on returnToTheory', () => {
    const opp = read('lib/moves/OpeningOpponent.ts');
    assert.match(opp, /exerciseResumePly/);
    assert.match(opp, /canResumeExercise\(\): boolean/);
    assert.match(opp, /getExerciseResumePly\(\): number \| null/);
    assert.match(
      opp,
      /this\.phase === 'outOfTheory'[\s\S]*player-deviation[\s\S]*this\.exerciseResumePly = this\.theoryExit\.ply/,
    );
    assert.match(opp, /returnToTheory\(\): void[\s\S]*this\.exerciseResumePly = null/);
    assert.match(opp, /newGame\(\): void[\s\S]*this\.exerciseResumePly = null/);
  });

  it('does not set resume ply for non-deviation engine continuation', () => {
    const opp = read('lib/moves/OpeningOpponent.ts');
    assert.match(
      opp,
      /else \{\s*this\.exerciseResumePly = null;\s*\}\s*this\.phase = 'engine'/,
    );
  });
});

describe('resume exercise UI wiring', () => {
  it('OpeningGameContext resumes via restoreGameToPly and cancels the engine', () => {
    const ctx = read('contexts/OpeningGameContext.tsx');
    assert.match(ctx, /resumeExercise/);
    assert.match(ctx, /canResumeExercise/);
    assert.match(ctx, /restoreGameToPly/);
    assert.match(ctx, /theoryMsg && exit\?\.kind === 'player-deviation'/);
    assert.match(ctx, /opp\.cancel\(\)/);
  });

  it('OpeningGameScreen exposes resume CTA and back-as-resume during exploration', () => {
    const screen = read('components/OpeningGameScreen.tsx');
    assert.match(screen, /opening-resume-exercise/);
    assert.match(screen, /canResumeExercise && resumeExercise\(\)/);
    assert.match(screen, /!canResumeExercise/);
    assert.match(screen, /openings\.resumeExercise/);
  });

  it('Recite continue offers Stockfish exploration without mutating the session board', () => {
    const cont = read('app/openings/continue.tsx');
    assert.match(cont, /ExerciseStockfishExploration/);
    assert.match(cont, /fenAfterPlayedSan/);
    assert.match(cont, /recite-continue-engine/);
    assert.match(cont, /resumeFromExploration/);
    assert.match(cont, /explorationFen/);
    const startIdx = cont.indexOf('startStockfishExploration');
    const resumeIdx = cont.indexOf('resumeFromExploration');
    assert.ok(startIdx >= 0 && resumeIdx > startIdx);
    const startBlock = cont.slice(startIdx, resumeIdx);
    assert.doesNotMatch(startBlock, /persistCurrentStats|markAbandoned/);
  });

  it('exploration component never writes opening stats', () => {
    const src = read('components/openings/ExerciseStockfishExploration.tsx');
    assert.match(src, /opening-resume-exercise/);
    assert.match(src, /never writes opening stats/);
    assert.doesNotMatch(src, /openingStats|OpeningReviewAttempt|persistRecite|markError|appendRevisionResult/);
  });

  it('exposes FR/EN resume copy', () => {
    const msg = read('lib/i18n/messages.ts');
    assert.match(msg, /openings\.resumeExercise/);
    assert.match(msg, /openings\.resumeExerciseStatus/);
    assert.match(msg, /Reprendre l'exercice/);
    assert.match(msg, /Resume exercise/);
  });
});
