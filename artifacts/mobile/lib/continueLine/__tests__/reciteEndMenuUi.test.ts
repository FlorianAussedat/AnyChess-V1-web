/**
 * UI contracts: Recite end menu mirrors Play chrome + deferred board reveal.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { translate } from '../../i18n/messages.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');

function read(rel: string): string {
  return readFileSync(join(root, rel), 'utf8');
}

describe('Récite end menu — Play-aligned panel', () => {
  const continueScreen = read('app/openings/continue.tsx');
  const panel = read('components/openings/ReciteEndPanel.tsx');
  const theory = read('components/openings/TheoryDecisionPanel.tsx');
  const playScreen = read('components/OpeningGameScreen.tsx');

  it('uses ReciteEndPanel on the continue route instead of the dialog bilan', () => {
    assert.match(continueScreen, /ReciteEndPanel/);
    assert.doesNotMatch(continueScreen, /presentReciteLineBilan/);
    assert.match(continueScreen, /boardRevealed/);
    assert.match(continueScreen, /setBoardRevealed\(false\)/);
  });

  it('keeps the board fully hidden during recitation', () => {
    // Mid-exercise ChessBoard is Lot 04 assist-only (display); never free during recite.
    assert.match(
      continueScreen,
      /!finished && snap\.phase === 'reciting' && assistBoardVisible \? \([\s\S]*?<ChessBoard/,
    );
    assert.match(continueScreen, /assistBoardVisible/);
    assert.match(continueScreen, /!finished &&/);
    // End panel owns the post-completion reveal board.
    assert.match(panel, /boardRevealed \? \(\s*<View[^>]+recite-end-board-block/);
    assert.match(panel, /recite-end-reveal-board/);
    assert.match(panel, /ChessBoard/);
  });

  it('exposes restart / next / quit like Play end intents', () => {
    assert.match(panel, /buildOpeningExerciseEndMenu/);
    assert.match(panel, /'replay-line': onRestart/);
    assert.match(panel, /'next-line': onNextLine/);
    assert.match(panel, /'finish-review': onQuit/);
    assert.match(panel, /<OpeningExerciseEndActions/);
  });

  it('wires view-line-progress from continue into ReciteEndPanel', () => {
    assert.match(panel, /onViewLineProgress/);
    assert.match(panel, /openings\.viewLineProgress/);
    assert.match(panel, /recite-view-line-progress/);
    assert.match(continueScreen, /onViewLineProgress=\{/);
    assert.match(continueScreen, /stats-line\?fileId=/);
  });

  it('reuses Play board visibility primitives without changing TheoryDecisionPanel', () => {
    assert.match(panel, /boardRevealed \? \(\s*<View[^>]+recite-end-board-block/);
    assert.match(playScreen, /TheoryDecisionPanel/);
    assert.match(theory, /theory-line-complete-actions/);
    // Recite must not pull Stockfish / analyzer end actions into the panel.
    assert.doesNotMatch(panel, /continueVsStockfish|continueVsEngine|analyzeGame/);
  });

  it('documents that board reveal does not write stats', () => {
    assert.match(panel, /never writes stats/);
    assert.match(continueScreen, /never feeds stats/);
    assert.match(translate('fr', 'openings.reciteBoardReviewHint'), /stats|maîtrise/i);
    assert.match(translate('en', 'openings.reciteRevealBoard'), /Reveal the board/);
  });

  it('resets reveal state on retry / new line', () => {
    assert.match(continueScreen, /retrySame[\s\S]*setBoardRevealed\(false\)/);
    assert.match(continueScreen, /startExercise[\s\S]*setBoardRevealed\(false\)/);
    assert.match(continueScreen, /statsSessionIdRef\.current = newOpeningStatsId/);
  });
});
