import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../../..');

function read(rel: string): string {
  return readFileSync(join(root, rel), 'utf8');
}

describe('vc21 recipe fixes — contracts', () => {
  it('repertoire terminology for hub module labels (FR/EN)', () => {
    const messages = read('lib/i18n/messages.ts');
    assert.match(messages, /'openings\.title': 'Répertoire d.ouvertures'/);
    assert.match(messages, /'openings\.title': 'Openings repertoire'/);
    assert.match(messages, /'openings\.review': 'Réviser mon répertoire'/);
    assert.match(messages, /'openings\.statsTitle': 'Progression du répertoire'/);
    assert.match(messages, /'openings\.commentExpand': 'Lire la suite'/);
    assert.match(messages, /'openings\.commentCollapse': 'Réduire'/);
  });

  it('AssistComment clamps height so expand/collapse changes layout', () => {
    const assist = read('components/openings/ExpectedMoveAssistBlock.tsx');
    assert.match(assist, /COMMENT_COLLAPSE_MAX_HEIGHT/);
    assert.match(assist, /maxHeight: collapsed \? COMMENT_COLLAPSE_MAX_HEIGHT/);
    assert.match(assist, /overflow: 'hidden'/);
    assert.match(assist, /opening-expected-pgn-comment/);
    assert.match(assist, /onSeekPly/);
    assert.match(assist, /GameReaderMoveList/);
  });

  it('OpeningGameContext exposes theory assistBoardFen on reveal-move', () => {
    const ctx = read('contexts/OpeningGameContext.tsx');
    assert.match(ctx, /assistBoardFen/);
    assert.match(ctx, /setAssistBoardFen/);
    assert.match(ctx, /player-deviation/);
    assert.match(ctx, /probe\.undo\(\)/);
    assert.match(ctx, /clearAssistBoard/);
    // Stockfish exploration leaves the real deviation on the board.
    assert.match(ctx, /continueVsEngine[\s\S]*setAssistBoardFen\(null\)/);
  });

  it('OpeningGameScreen presents assistBoardFen / seek fen on the board', () => {
    const screen = read('components/OpeningGameScreen.tsx');
    assert.match(screen, /presentationBoard/);
    assert.match(screen, /assistBoardFen/);
    assert.match(screen, /onSeekRevealedPly/);
    assert.match(screen, /lineSeekPly/);
  });

  it('ClassicGameScreen hides the Stockfish clock', () => {
    const classic = read('components/ClassicGameScreen.tsx');
    assert.doesNotMatch(classic, /classic-clock-opponent/);
    assert.match(classic, /classic-clock-player/);
    assert.match(classic, /Stockfish has no visible clock/);
  });

  it('GameContext pauses human clock while Stockfish thinks', () => {
    const ctx = read('contexts/GameContext.tsx');
    assert.match(ctx, /afterHumanMovePause/);
    assert.match(ctx, /resumeHuman/);
    assert.match(ctx, /clocksRef\.current\.pause\(\)/);
  });

  it('Android safe insets floor StatusBar / nav bar', () => {
    const insets = read('hooks/useAppSafeInsets.ts');
    assert.match(insets, /StatusBar\.currentHeight/);
    assert.match(insets, /Math\.max\(insets\.bottom, isAndroid \? 16/);
  });

  it('GameReaderMoveList can highlight expected ply independently', () => {
    const list = read('components/gameLibrary/GameReaderMoveList.tsx');
    assert.match(list, /expectedPly/);
    assert.match(list, /whiteExpected/);
  });

  it('hot navigation paths reuse trainingPaths cache (not raw buildRepertoire)', () => {
    const review = read('lib/repertoire/pickReviewLine.ts');
    assert.match(review, /cachedTrainingPathsForPgn/);
    assert.doesNotMatch(review, /buildRepertoire\(/);

    const mastery = read('hooks/usePedagogicalMastery.ts');
    assert.match(mastery, /cachedTrainingPathsForPgn/);
    assert.doesNotMatch(mastery, /buildRepertoire\(/);

    const statsLine = read('app/openings/stats-line.tsx');
    assert.match(statsLine, /cachedTrainingPathsForPgn/);
    assert.doesNotMatch(statsLine, /buildRepertoire\(/);

    const statsAttempt = read('app/openings/stats-attempt.tsx');
    assert.match(statsAttempt, /cachedTrainingPathsForPgn/);
    assert.doesNotMatch(statsAttempt, /buildRepertoire\(/);

    const tree = read('app/openings/tree.tsx');
    assert.match(tree, /cachedTrainingPathsForPgn/);
    assert.doesNotMatch(tree, /buildRepertoire\(/);

    const scope = read('lib/openingStatsDashboard/scope.ts');
    assert.match(scope, /cachedTrainingPathsForPgn/);
  });

  it('openings stack keeps Eclipse contentStyle background', () => {
    const layout = read('app/openings/_layout.tsx');
    assert.match(layout, /contentStyle:\s*\{\s*backgroundColor:\s*colors\.background/);
  });

  it('tree modals are transparent and use app safe insets floors', () => {
    const graphic = read('components/openings/tree/OpeningTreeGraphic.tsx');
    assert.match(graphic, /Modal[\s\S]*transparent/);
    const sheet = read('components/openings/tree/OpeningTreeNodeSheet.tsx');
    assert.match(sheet, /transparent/);
    assert.match(sheet, /useAppSafeInsets/);
    assert.doesNotMatch(sheet, /useSafeAreaInsets/);
  });

  it('import/delete and account discard invalidate trainingPaths cache', () => {
    const svc = read('lib/repertoire/RepertoireService.ts');
    assert.match(svc, /discardCachedSnapshot[\s\S]*invalidateTrainingPathsCache\(\)/);
    assert.match(svc, /async importPgn[\s\S]*invalidateTrainingPathsCache\(text\)/);
    assert.match(svc, /async deletePgn[\s\S]*invalidateTrainingPathsCache\(file\.pgnText\)/);
  });
});
