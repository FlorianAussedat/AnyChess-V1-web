/**
 * Lot 13C — independent Lichess / Chess.com remembered usernames (contracts).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

describe('Lot 13C platform username prefs', () => {
  it('stores and restores lichess / chesscom handles independently', () => {
    const prefs = read('lib/gameRepertoireAnalysis/platformUsernamePrefs.ts');
    const importUi = read('components/library/PersonalGameImport.tsx');
    assert.match(prefs, /lichess\?: string/);
    assert.match(prefs, /chesscom\?: string/);
    assert.match(prefs, /\[platform\]: username\.trim\(\)/);
    assert.match(importUi, /prefs\.lichess/);
    assert.match(importUi, /prefs\.chesscom/);
    // Switching platform must not keep the other handle.
    assert.match(importUi, /setUsername\(remembered \?\? ''\)/);
  });
});
