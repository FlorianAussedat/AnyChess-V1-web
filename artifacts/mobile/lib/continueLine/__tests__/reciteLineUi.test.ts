/**
 * UI / i18n / regression guards for Récite la ligne.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { translate } from '../../i18n/messages.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { RECITE_LINE_MODE_ID, LEGACY_CONTINUE_LINE_MODE_ID } from '../reciteTelemetry.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');

function read(rel: string): string {
  return readFileSync(join(root, rel), 'utf8');
}

describe('Récite la ligne — copy replacement', () => {
  it('exposes FR/EN titles for the renamed exercise', () => {
    assert.equal(translate('fr', 'openings.continueLine'), 'Récite la ligne');
    assert.equal(translate('en', 'openings.continueLine'), 'Recite the line');
    assert.match(translate('fr', 'openings.continueLineDesc'), /sans échiquier/);
    assert.match(translate('en', 'openings.continueLineDesc'), /without a board/);
  });

  it('does not leave active Continue-la-ligne titles in the openings UI', () => {
    const continueScreen = read('app/openings/continue.tsx');
    assert.match(continueScreen, /openings\.continueLine/);
    assert.match(continueScreen, /recite-reveal/);
    assert.match(continueScreen, /revealExpectedMove/);
    assert.match(continueScreen, /recite-continue-engine/);
    assert.match(continueScreen, /ExerciseStockfishExploration/);
    // End menu is in-screen (ReciteEndPanel); dialog bilan is no longer mounted.
    assert.match(continueScreen, /ReciteEndPanel/);
    assert.doesNotMatch(continueScreen, /presentReciteLineBilan/);
    // Exercise route itself does not import ChessBoard (exploration + end panel own it).
    assert.doesNotMatch(continueScreen, /components\/ChessBoard/);
    assert.doesNotMatch(continueScreen, /Continue la ligne/);
  });

  it('keeps the historical storage key while documenting recite semantics', () => {
    assert.equal(StorageKeys.continueLineRecent.key, 'anychess.continueLine.recent.v1');
    assert.notEqual(RECITE_LINE_MODE_ID, LEGACY_CONTINUE_LINE_MODE_ID);
    const historyDoc = read('docs/0.0.8-recite-line-history.md');
    assert.match(historyDoc, /anychess\.continueLine\.recent\.v1/);
    assert.match(historyDoc, /ne mesurent pas la même compétence/);
  });

  it('does not regress other opening exercise routes', () => {
    const play = read('app/openings/play.tsx');
    const study = read('app/openings/study.tsx');
    assert.match(play, /OpeningGame/);
    assert.match(study, /opening-study-play-line/);
    assert.match(study, /opening-study-continue-line/);
  });
});
