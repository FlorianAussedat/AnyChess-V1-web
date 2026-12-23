/**
 * Puzzle persistence failures stay visible and do not claim a save.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { translate } from '../../i18n/messages.ts';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');

function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

describe('puzzle persistence errors', () => {
  it('does not swallow history or streak write failures in PuzzleContext', () => {
    const ctx = read('contexts/PuzzleContext.tsx');
    assert.doesNotMatch(ctx, /appendHistory\([\s\S]*?\.catch\(\(\) => \{\}\)/);
    assert.doesNotMatch(ctx, /ignore persistence errors/);
    assert.match(ctx, /puzzle\.persistFailed/);
    assert.match(ctx, /retryPersist/);
    assert.match(ctx, /persistFinishedAttempt/);
    assert.match(ctx, /puzzleAttemptStore\.commit/);
    assert.match(ctx, /previousIdReady: false/);
    assert.match(ctx, /waitForPuzzlePersist/);
    assert.match(ctx, /if \(!pending\.previousIdReady\)/);
    assert.doesNotMatch(ctx, /PuzzleAttemptPersistence/);
    assert.doesNotMatch(ctx, /puzzleHistoryStorage\.appendHistory/);
    assert.doesNotMatch(ctx, /puzzleStreakStore\.recordResult/);
  });

  it('reloads Records when the screen is shown again', () => {
    assert.match(read('app/records.tsx'), /useFocusEffect/);
    assert.match(read('app/puzzles/records.tsx'), /useFocusEffect/);
  });

  it('shows the unsaved result on the puzzle screens and records page', () => {
    assert.match(read('components/puzzles/PuzzleResultsPhase.tsx'), /puzzle-persist-error/);
    assert.match(read('components/puzzles/PuzzlePlayingPhase.tsx'), /persistError/);
    assert.match(read('components/puzzles/PuzzleSettingsPhase.tsx'), /persistError/);
    assert.match(read('app/puzzles/records.tsx'), /puzzle\.persistFailed/);
    assert.match(translate('fr', 'puzzle.persistFailed'), /n’a pas été enregistré/);
    assert.match(translate('en', 'puzzle.persistFailed'), /was not saved/);
  });
});
