import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createClockState,
  displayedRemainingMs,
  onHumanMoveHumanOnly,
  pauseClocks,
  resumeClock,
  startClocks,
} from '../clockEngine.ts';
import { getClassicTimeControl } from '../timeControls.ts';
import { ClassicClockSession } from '../ClassicClockSession.ts';

describe('classic human-only clock', () => {
  it('does not drain the human clock while paused for Stockfish', () => {
    let state = createClockState(getClassicTimeControl('blitz'));
    state = startClocks(state, 0);
    state = onHumanMoveHumanOnly(state, 'w', 5_000);
    assert.equal(state.active, null);
    assert.equal(state.remainingMs.w, 180_000 - 5_000 + 2_000);

    state = pauseClocks(state, 10_000);
    assert.equal(state.active, null);
    // 20s of "SF thinking" must not touch White.
    assert.equal(displayedRemainingMs(state, 'w', 30_000), state.remainingMs.w);

    state = resumeClock(state, 'w', 30_000);
    assert.equal(state.active, 'w');
    assert.equal(displayedRemainingMs(state, 'w', 31_000), state.remainingMs.w - 1_000);
  });

  it('session afterHumanMovePause freezes until resumeHuman', () => {
    const session = new ClassicClockSession('bullet');
    session.beginGame(0);
    session.afterHumanMovePause('w', 2_000);
    assert.equal(session.snapshot.active, null);
    const before = session.remaining('w', 2_000);
    assert.equal(session.remaining('w', 20_000), before);
    session.resumeHuman('w', 20_000);
    assert.equal(session.snapshot.active, 'w');
    assert.ok(session.remaining('w', 21_000) < before);
  });

  it('Black-as-human starts paused so White/SF never ticks', () => {
    const session = new ClassicClockSession('rapid');
    session.beginGame(0);
    session.pause(0);
    assert.equal(session.snapshot.active, null);
    assert.equal(session.remaining('w', 30_000), 600_000);
    assert.equal(session.remaining('b', 30_000), 600_000);
    session.resumeHuman('b', 30_000);
    assert.equal(session.snapshot.active, 'b');
  });
});
