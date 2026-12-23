/**
 * Independent model of the reader persistence store.
 * Sequences stay on one thread. Termination is checked by a parent process
 * in sqlitePreviewReaderModelProgress.test.ts.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { parseReaderPgn } from '../parseReaderPgn.ts';
import { createGameReaderState } from '../gameReaderState.ts';
import {
  SharedGameSessionStore,
  SHARED_GAME_SESSION_STORAGE_KEY,
  validateSharedGameSession,
  type SharedGameSession,
  type SharedGameSessionInput,
} from '../sharedReaderPosition.ts';

const PGN = `[White "White"]
[Black "Black"]
[Result "*"]

1. e4 e5 *`;

type DiskValue = { gameId: string; boardFlipped: boolean } | null;
type LogicalValue = 'unknown' | 'absent' | DiskValue;

const ACTIONS = ['saveOn', 'saveOff', 'scheduleOn', 'clear', 'flush', 'load'] as const;
type Action = (typeof ACTIONS)[number];

function baseInput(boardFlipped: boolean): SharedGameSessionInput {
  const parsed = parseReaderPgn(PGN);
  if (!parsed.ok) throw new Error('pgn');
  const state = createGameReaderState(parsed.game, 0);
  return {
    gameId: 'model-game',
    game: { ...state.game, id: 'model-game' },
    currentNodeId: state.currentNodeId,
    activeLineNodeIds: [...state.activeLineNodeIds],
    boardFlipped,
    explorationOriginNodeId: null,
  };
}

function diskOf(raw: string | null): DiskValue {
  if (!raw) return null;
  const session = validateSharedGameSession(JSON.parse(raw));
  if (!session) return null;
  return { gameId: session.gameId, boardFlipped: session.boardFlipped };
}

function observed(session: SharedGameSession | null): DiskValue {
  if (!session) return null;
  return { gameId: session.gameId, boardFlipped: session.boardFlipped };
}

class ReaderModel {
  logical: LogicalValue = 'unknown';
  disk: DiskValue = null;
  deferred: DiskValue = null;
  failed = false;
  fault = false;

  private write(next: DiskValue): void {
    if (this.fault) {
      this.failed = true;
      throw new Error('model_fault');
    }
    this.disk = next;
    this.failed = false;
  }

  save(boardFlipped: boolean): 'fulfilled' | 'rejected' {
    this.deferred = null;
    this.logical = { gameId: 'model-game', boardFlipped };
    try {
      this.write(this.logical);
      return 'fulfilled';
    } catch {
      return 'rejected';
    }
  }

  schedule(boardFlipped: boolean): void {
    this.logical = { gameId: 'model-game', boardFlipped };
    this.deferred = this.logical;
    this.failed = false;
  }

  clear(): 'fulfilled' | 'rejected' {
    this.deferred = null;
    this.logical = 'absent';
    try {
      this.write(null);
      return 'fulfilled';
    } catch {
      return 'rejected';
    }
  }

  flush(): 'fulfilled' | 'rejected' {
    if (this.deferred) {
      const pending = this.deferred;
      this.deferred = null;
      try {
        this.write(pending);
        return 'fulfilled';
      } catch {
        return 'rejected';
      }
    }
    if (!this.failed) return 'fulfilled';
    try {
      this.write(this.logical === 'absent' || this.logical === 'unknown' ? null : this.logical);
      return 'fulfilled';
    } catch {
      return 'rejected';
    }
  }

  load(): DiskValue {
    if (this.logical === 'unknown') {
      this.logical = this.disk ?? 'absent';
    }
    const known = this.logical;
    if (known === null || known === 'absent') return null;
    return known;
  }

  peek(): DiskValue {
    if (this.logical === 'unknown' || this.logical === 'absent') return null;
    return this.logical;
  }
}

function sequences(length: number): Action[][] {
  if (length === 0) return [[]];
  const shorter = sequences(length - 1);
  const out: Action[][] = [];
  for (const prefix of shorter) {
    for (const action of ACTIONS) out.push([...prefix, action]);
  }
  return out;
}

async function runSequence(sequence: Action[], fault: boolean): Promise<void> {
  const memory = new MemoryKeyValueStorage();
  let failing = fault;
  const store = new SharedGameSessionStore(memory);
  store.replaceStorageForTests({
    getItem: (key) => memory.getItem(key),
    setItem: async (key, value) => {
      if (failing) throw new Error('model_fault');
      await memory.setItem(key, value);
    },
    removeItem: async (key) => {
      if (failing) throw new Error('model_fault');
      await memory.removeItem(key);
    },
  }, { debounceMs: 60_000 });

  const model = new ReaderModel();
  model.fault = fault;
  for (const action of sequence) {
    if (action === 'saveOn' || action === 'saveOff') {
      const boardFlipped = action === 'saveOn';
      const expected = model.save(boardFlipped);
      const settled = await Promise.allSettled([store.saveSharedGameSession(baseInput(boardFlipped))]);
      assert.equal(settled[0]?.status, expected, sequence.join(','));
    } else if (action === 'scheduleOn') {
      model.schedule(true);
      store.scheduleSaveSharedGameSession(baseInput(true));
    } else if (action === 'clear') {
      const expected = model.clear();
      const settled = await Promise.allSettled([store.clearSharedGameSession()]);
      assert.equal(settled[0]?.status, expected, sequence.join(','));
    } else if (action === 'flush') {
      const expected = model.flush();
      const settled = await Promise.allSettled([store.flushSharedGameSession()]);
      assert.equal(settled[0]?.status, expected, sequence.join(','));
    } else {
      const expected = model.load();
      const loaded = await store.loadSharedGameSession('model-game');
      assert.deepEqual(observed(loaded), expected, sequence.join(','));
    }

    assert.deepEqual(observed(store.peekSharedGameSession()), model.peek(), sequence.join(','));
    assert.deepEqual(diskOf(await memory.getItem(SHARED_GAME_SESSION_STORAGE_KEY)), model.disk, sequence.join(','));
  }

  failing = false;
  model.fault = false;
  const flushed = await store.flushSharedGameSession();
  model.flush();
  const expected = model.logical === 'absent' || model.logical === 'unknown' ? null : model.logical;
  assert.deepEqual(
    flushed ? { gameId: flushed.gameId, boardFlipped: flushed.boardFlipped } : null,
    expected,
    sequence.join(','),
  );
  assert.deepEqual(diskOf(await memory.getItem(SHARED_GAME_SESSION_STORAGE_KEY)), model.disk, sequence.join(','));
  store.retire();
}

describe('shared game session model', () => {
  it('matches the independent model on short sequences, including repeated write failures', async () => {
    const all = [...sequences(1), ...sequences(2), ...sequences(3)];
    for (const sequence of all) {
      await runSequence(sequence, false);
      await runSequence(sequence, true);
    }
  });

  it('keeps admitted snapshots after the caller mutates the game and the returned session', async () => {
    const memory = new MemoryKeyValueStorage();
    const store = new SharedGameSessionStore(memory);
    store.replaceStorageForTests(memory, { debounceMs: 20 });
    const input = baseInput(false);
    const lines = input.activeLineNodeIds;
    const saved = await store.saveSharedGameSession(input);
    lines.push('caller-line');
    input.game.headers = { ...input.game.headers, white: 'mutated-input' };
    saved.game.headers = { ...saved.game.headers, white: 'mutated-return' };
    saved.activeLineNodeIds.push('returned-line');
    const peeked = store.peekSharedGameSession();
    assert.notEqual(peeked?.game.headers.white, 'mutated-input');
    assert.notEqual(peeked?.game.headers.white, 'mutated-return');
    assert.equal(peeked?.activeLineNodeIds.includes('caller-line'), false);
    assert.equal(peeked?.activeLineNodeIds.includes('returned-line'), false);
    const raw = await memory.getItem(SHARED_GAME_SESSION_STORAGE_KEY);
    assert.doesNotMatch(raw ?? '', /mutated-input|mutated-return|caller-line|returned-line/);
    store.retire();
  });

  it('refuses mutations while closing and accepts them again after a cancelled close', async () => {
    const memory = new MemoryKeyValueStorage();
    const store = new SharedGameSessionStore(memory);
    store.replaceStorageForTests(memory, { debounceMs: 20 });
    await store.saveSharedGameSession(baseInput(false));
    store.beginClosing();
    assert.throws(() => store.scheduleSaveSharedGameSession(baseInput(true)), /sqlitepreview_restore_in_progress/);
    await assert.rejects(() => store.saveSharedGameSession(baseInput(true)), /sqlitepreview_restore_in_progress/);
    await assert.rejects(() => store.clearSharedGameSession(), /sqlitepreview_restore_in_progress/);
    const flushed = await store.flushSharedGameSession();
    assert.equal(flushed?.boardFlipped, false);
    store.cancelClosing();
    const saved = await store.saveSharedGameSession(baseInput(true));
    assert.equal(saved.boardFlipped, true);
    store.retire();
    await assert.rejects(() => store.flushSharedGameSession(), /sqlitepreview_stale_session/);
  });

  it('does not publish a cold disk read after the session generation changes', async () => {
    const memory = new MemoryKeyValueStorage();
    await memory.setItem(SHARED_GAME_SESSION_STORAGE_KEY, JSON.stringify({
      ...baseInput(true),
      version: 1,
      updatedAt: 1,
    }));
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const store = new SharedGameSessionStore({
      getItem: async (key) => {
        entered();
        await gate;
        return memory.getItem(key);
      },
      setItem: (key, value) => memory.setItem(key, value),
      removeItem: (key) => memory.removeItem(key),
    });
    const loading = store.loadSharedGameSession('model-game');
    await started;
    store.retire();
    release();
    await assert.rejects(() => loading, /sqlitepreview_stale_session/);
  });
});
