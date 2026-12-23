/**
 * Shared Lecteur/AnyLyseur session persistence + exploration origin.
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import {
  createGameReaderState,
  goToNext,
  parseReaderPgn,
} from '../index.ts';
import {
  playMoveOnReader,
  returnToExplorationOrigin,
  EXPLORATION_ORIGIN_START,
} from '../explorationMoves.ts';
import {
  __resetSharedGameSessionForTests,
  __setSharedGameSessionStorageForTests,
  clearSharedGameSession,
  flushSharedGameSession,
  loadSharedGameSession,
  peekSharedGameSession,
  saveSharedGameSession,
  scheduleSaveSharedGameSession,
  SHARED_GAME_SESSION_STORAGE_KEY,
  validateSharedGameSession,
} from '../sharedReaderPosition.ts';

const SHORT_PGN = `[White "White"]
[Black "Black"]
[Result "*"]

1. e4 e5 2. Nf3 *`;

beforeEach(() => {
  const storage = new MemoryKeyValueStorage();
  __setSharedGameSessionStorageForTests(storage, { debounceMs: 20 });
});

afterEach(() => {
  __resetSharedGameSessionForTests();
});

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('StorageKeys.gameSession', () => {
  it('registers the versioned session key', () => {
    assert.equal(StorageKeys.gameSession.key, 'anychess.gameSession.v1');
    assert.equal(SHARED_GAME_SESSION_STORAGE_KEY, 'anychess.gameSession.v1');
  });
});

describe('shared game session save/restore', () => {
  it('round-trips through storage and restores exploration origin', async () => {
    const storage = new MemoryKeyValueStorage();
    __setSharedGameSessionStorageForTests(storage, { debounceMs: 20 });

    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;

    let state = createGameReaderState(parsed.game, 0);
    state = goToNext(state); // e4
    const originBefore = state.currentNodeId;
    state = playMoveOnReader(state, 'b8', 'c6');
    assert.equal(state.explorationOriginNodeId, originBefore);

    await saveSharedGameSession({
      gameId: state.game.id,
      game: state.game,
      currentNodeId: state.currentNodeId,
      activeLineNodeIds: state.activeLineNodeIds,
      boardFlipped: true,
      explorationOriginNodeId: state.explorationOriginNodeId,
      analysisProfileId: 'fast',
      analysisCacheSummary: {
        analyzedNodeCount: 1,
        lastFen: state.currentFen,
        profileId: 'fast',
      },
    });

    // Simulate refresh: clear memory, keep storage.
    __setSharedGameSessionStorageForTests(storage, { debounceMs: 20 });
    assert.equal(peekSharedGameSession(), null);

    const loaded = await loadSharedGameSession(state.game.id);
    assert.ok(loaded);
    assert.equal(loaded!.gameId, state.game.id);
    assert.equal(loaded!.currentNodeId, state.currentNodeId);
    assert.equal(loaded!.boardFlipped, true);
    assert.equal(loaded!.explorationOriginNodeId, originBefore);
    assert.equal(loaded!.analysisProfileId, 'fast');
    assert.equal(loaded!.analysisCacheSummary?.analyzedNodeCount, 1);
    assert.ok(loaded!.game.nodesById[state.currentNodeId!]);
    assert.equal(
      loaded!.game.nodesById[state.currentNodeId!]!.san,
      'Nc6',
    );

    const restored = createGameReaderState(
      loaded!.game,
      loaded!.currentNodeId,
      loaded!.boardFlipped,
      loaded!.explorationOriginNodeId,
    );
    assert.equal(restored.currentNodeId, state.currentNodeId);
    assert.equal(restored.explorationOriginNodeId, originBefore);
    assert.equal(restored.boardFlipped, true);

    const back = returnToExplorationOrigin(restored);
    assert.equal(back.currentNodeId, originBefore);
    assert.equal(back.explorationOriginNodeId, originBefore);
    assert.ok(back.game.nodesById[state.currentNodeId!], 'variation kept');
  });

  it('debounces scheduleSave and does not require flush for eventual write', async () => {
    const storage = new MemoryKeyValueStorage();
    __setSharedGameSessionStorageForTests(storage, { debounceMs: 30 });

    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    let state = createGameReaderState(parsed.game, 1);

    scheduleSaveSharedGameSession({
      gameId: state.game.id,
      game: state.game,
      currentNodeId: state.currentNodeId,
      activeLineNodeIds: state.activeLineNodeIds,
      boardFlipped: false,
      explorationOriginNodeId: null,
    });
    state = goToNext(state);
    scheduleSaveSharedGameSession({
      gameId: state.game.id,
      game: state.game,
      currentNodeId: state.currentNodeId,
      activeLineNodeIds: state.activeLineNodeIds,
      boardFlipped: false,
      explorationOriginNodeId: null,
    });

    assert.equal(await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY), null);
    await sleep(50);
    const raw = await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY);
    assert.ok(raw);
    const parsedSession = validateSharedGameSession(JSON.parse(raw!));
    assert.ok(parsedSession);
    assert.equal(parsedSession!.currentNodeId, state.currentNodeId);
  });

  it('clearSharedGameSession removes only the session key', async () => {
    const storage = new MemoryKeyValueStorage();
    __setSharedGameSessionStorageForTests(storage, { debounceMs: 5 });
    await storage.setItem('anychess.other.v1', 'keep');

    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const state = createGameReaderState(parsed.game, 0);
    await saveSharedGameSession({
      gameId: state.game.id,
      game: state.game,
      currentNodeId: null,
      activeLineNodeIds: state.activeLineNodeIds,
      boardFlipped: false,
      explorationOriginNodeId: null,
    });
    await clearSharedGameSession();
    assert.equal(await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY), null);
    assert.equal(await storage.getItem('anychess.other.v1'), 'keep');
  });

  it('does not rewrite an older failed save after a newer save is confirmed', async () => {
    const storage = new MemoryKeyValueStorage();
    let failWrites = false;
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let hold = false;
    __setSharedGameSessionStorageForTests({
      getItem: (key: string) => storage.getItem(key),
      setItem: async (key: string, value: string) => {
        if (failWrites) throw new Error('disk_full');
        if (hold) {
          entered();
          await gate;
        }
        await storage.setItem(key, value);
      },
      removeItem: (key: string) => storage.removeItem(key),
    }, { debounceMs: 5 });
    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const state = createGameReaderState(parsed.game, 1);
    const base = {
      gameId: state.game.id,
      game: state.game,
      currentNodeId: state.currentNodeId,
      activeLineNodeIds: state.activeLineNodeIds,
      explorationOriginNodeId: null,
    };
    failWrites = true;
    scheduleSaveSharedGameSession({ ...base, boardFlipped: false });
    await new Promise((resolve) => setTimeout(resolve, 30));
    await assert.rejects(() => flushSharedGameSession(), /disk_full/);

    failWrites = false;
    hold = true;
    const saving = saveSharedGameSession({ ...base, boardFlipped: true });
    await started;
    const flushing = flushSharedGameSession();
    const concurrent = flushSharedGameSession();
    release();
    const saved = await saving;
    await flushing;
    await concurrent;
    assert.equal(saved.boardFlipped, true);
    assert.match((await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY)) ?? '', /"boardFlipped":true/);

    hold = false;
    failWrites = true;
    await assert.rejects(
      () => saveSharedGameSession({ ...base, boardFlipped: false }),
      /disk_full/,
    );
    failWrites = false;
    const recovered = await flushSharedGameSession();
    assert.equal(recovered?.boardFlipped, false);
    scheduleSaveSharedGameSession({ ...base, boardFlipped: true });
    const latest = await flushSharedGameSession();
    assert.equal(latest?.boardFlipped, true);
    assert.match((await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY)) ?? '', /"boardFlipped":true/);
  });

  it('clears the session after an in-flight save and retries a failed clear', async () => {
    const storage = new MemoryKeyValueStorage();
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let hold = true;
    let failRemove = false;
    __setSharedGameSessionStorageForTests({
      getItem: (key: string) => storage.getItem(key),
      setItem: async (key: string, value: string) => {
        if (hold) {
          entered();
          await gate;
        }
        await storage.setItem(key, value);
      },
      removeItem: async (key: string) => {
        if (failRemove) throw new Error('clear_failed');
        await storage.removeItem(key);
      },
    }, { debounceMs: 5 });
    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const state = createGameReaderState(parsed.game, 0);
    const saving = saveSharedGameSession({
      gameId: state.game.id,
      game: state.game,
      currentNodeId: null,
      activeLineNodeIds: state.activeLineNodeIds,
      boardFlipped: false,
      explorationOriginNodeId: null,
    });
    await started;
    const clearing = clearSharedGameSession();
    release();
    await saving;
    await clearing;
    await flushSharedGameSession();
    assert.equal(await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY), null);
    assert.equal(peekSharedGameSession(), null);

    hold = false;
    await saveSharedGameSession({
      gameId: state.game.id,
      game: state.game,
      currentNodeId: null,
      activeLineNodeIds: state.activeLineNodeIds,
      boardFlipped: true,
      explorationOriginNodeId: null,
    });
    failRemove = true;
    await assert.rejects(() => clearSharedGameSession(), /clear_failed/);
    assert.match((await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY)) ?? '', /"boardFlipped":true/);
    failRemove = false;
    await flushSharedGameSession();
    assert.equal(await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY), null);
  });

  it('flush persists a newer deferred save accepted while an earlier write is in flight', async () => {
    const storage = new MemoryKeyValueStorage();
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let hold = true;
    __setSharedGameSessionStorageForTests({
      getItem: (key: string) => storage.getItem(key),
      setItem: async (key: string, value: string) => {
        if (hold) {
          entered();
          await gate;
        }
        await storage.setItem(key, value);
      },
      removeItem: (key: string) => storage.removeItem(key),
    }, { debounceMs: 5 });
    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const state = createGameReaderState(parsed.game, 1);
    const base = {
      gameId: state.game.id,
      game: state.game,
      currentNodeId: state.currentNodeId,
      activeLineNodeIds: state.activeLineNodeIds,
      explorationOriginNodeId: null,
    };
    const saving = saveSharedGameSession({ ...base, boardFlipped: false });
    await started;
    const flushing = flushSharedGameSession();
    scheduleSaveSharedGameSession({ ...base, boardFlipped: true });
    hold = false;
    release();
    await saving;
    const flushed = await flushing;
    assert.equal(flushed?.boardFlipped, true);
    assert.match((await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY)) ?? '', /"boardFlipped":true/);
  });

  it('keeps a newer in-memory session when a slower disk read finishes later', async () => {
    const storage = new MemoryKeyValueStorage();
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let holdRead = false;
    __setSharedGameSessionStorageForTests({
      getItem: async (key: string) => {
        if (holdRead) {
          entered();
          await gate;
        }
        return storage.getItem(key);
      },
      setItem: (key: string, value: string) => storage.setItem(key, value),
      removeItem: (key: string) => storage.removeItem(key),
    }, { debounceMs: 5 });
    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const state = createGameReaderState(parsed.game, 1);
    const base = {
      gameId: state.game.id,
      game: state.game,
      currentNodeId: state.currentNodeId,
      activeLineNodeIds: state.activeLineNodeIds,
      explorationOriginNodeId: null,
    };
    await saveSharedGameSession({ ...base, boardFlipped: false });
    __setSharedGameSessionStorageForTests({
      getItem: async (key: string) => {
        if (holdRead) {
          entered();
          await gate;
        }
        return storage.getItem(key);
      },
      setItem: (key: string, value: string) => storage.setItem(key, value),
      removeItem: (key: string) => storage.removeItem(key),
    }, { debounceMs: 5 });
    holdRead = true;
    const loading = loadSharedGameSession(state.game.id);
    await started;
    await saveSharedGameSession({ ...base, boardFlipped: true });
    release();
    const loaded = await loading;
    assert.equal(loaded?.boardFlipped, true);
    assert.equal(peekSharedGameSession()?.boardFlipped, true);
  });

  it('confirms an immediate save or clear only after that mutation reaches storage', async () => {
    const storage = new MemoryKeyValueStorage();
    const writes: string[] = [];
    let failBoard: boolean | null = null;
    __setSharedGameSessionStorageForTests({
      getItem: (key: string) => storage.getItem(key),
      setItem: async (key: string, value: string) => {
        writes.push(value.includes('"boardFlipped":true') ? 'B' : value.includes('"gameId":"A"') ? 'A' : 'X');
        if (failBoard === true && value.includes('"boardFlipped":true')) throw new Error('IO-B');
        await storage.setItem(key, value);
      },
      removeItem: async (key: string) => {
        writes.push('clear');
        await storage.removeItem(key);
      },
    }, { debounceMs: 30 });
    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const state = createGameReaderState(parsed.game, 1);
    const base = {
      gameId: state.game.id,
      game: state.game,
      currentNodeId: state.currentNodeId,
      activeLineNodeIds: state.activeLineNodeIds,
      explorationOriginNodeId: null,
    };
    await saveSharedGameSession({ ...base, gameId: 'X', boardFlipped: false });
    writes.length = 0;
    failBoard = true;
    const savingA = saveSharedGameSession({ ...base, gameId: 'A', boardFlipped: false });
    const savingB = saveSharedGameSession({ ...base, gameId: 'B', boardFlipped: true });
    const settled = await Promise.allSettled([savingA, savingB]);
    assert.equal(settled[0]?.status, 'fulfilled');
    assert.equal(settled[1]?.status, 'rejected');
    assert.deepEqual(writes, ['A', 'B']);
    assert.match((await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY)) ?? '', /"gameId":"A"/);
    failBoard = null;
    const recovered = await flushSharedGameSession();
    assert.equal(recovered?.gameId, 'B');
    assert.match((await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY)) ?? '', /"gameId":"B"/);

    writes.length = 0;
    await saveSharedGameSession({ ...base, gameId: 'X', boardFlipped: false });
    failBoard = true;
    const clearing = clearSharedGameSession();
    const savingAfterClear = saveSharedGameSession({ ...base, gameId: 'B', boardFlipped: true });
    const clearSettled = await Promise.allSettled([clearing, savingAfterClear]);
    assert.equal(clearSettled[0]?.status, 'fulfilled');
    assert.equal(clearSettled[1]?.status, 'rejected');
    assert.deepEqual(writes, ['X', 'clear', 'B']);
    assert.equal(await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY), null);
    failBoard = null;
    await flushSharedGameSession();
    assert.match((await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY)) ?? '', /"gameId":"B"/);

    writes.length = 0;
    await saveSharedGameSession({ ...base, gameId: 'X', boardFlipped: false });
    const immediate = saveSharedGameSession({ ...base, gameId: 'A', boardFlipped: false });
    scheduleSaveSharedGameSession({ ...base, gameId: 'B', boardFlipped: true });
    const confirmed = await immediate;
    assert.equal(confirmed.gameId, 'A');
    assert.match((await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY)) ?? '', /"gameId":"A"/);
    const deferred = await flushSharedGameSession();
    assert.equal(deferred?.gameId, 'B');
    assert.match((await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY)) ?? '', /"gameId":"B"/);
  });

  it('keeps memory, flush, and disk aligned when a read overlaps a newer save', async () => {
    const storage = new MemoryKeyValueStorage();
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let hold = false;
    __setSharedGameSessionStorageForTests({
      getItem: (key: string) => storage.getItem(key),
      setItem: async (key: string, value: string) => {
        if (hold && value.includes('"gameId":"Y"')) {
          entered();
          await gate;
        }
        await storage.setItem(key, value);
      },
      removeItem: (key: string) => storage.removeItem(key),
    }, { debounceMs: 5 });
    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const state = createGameReaderState(parsed.game, 1);
    const base = {
      gameId: state.game.id,
      game: state.game,
      currentNodeId: state.currentNodeId,
      activeLineNodeIds: state.activeLineNodeIds,
      explorationOriginNodeId: null,
    };
    await saveSharedGameSession({ ...base, gameId: 'B', boardFlipped: false });
    hold = true;
    const saving = saveSharedGameSession({ ...base, gameId: 'Y', boardFlipped: true });
    await started;
    const loading = loadSharedGameSession('B');
    release();
    await saving;
    const loaded = await loading;
    const flushed = await flushSharedGameSession();
    assert.equal(loaded, null);
    assert.equal(flushed?.gameId, 'Y');
    assert.equal(peekSharedGameSession()?.gameId, 'Y');
    assert.match((await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY)) ?? '', /"gameId":"Y"/);
  });

  it('does not reload a cleared session after a failed clear, and flush returns the empty state', async () => {
    const storage = new MemoryKeyValueStorage();
    let failRemove = false;
    __setSharedGameSessionStorageForTests({
      getItem: (key: string) => storage.getItem(key),
      setItem: (key: string, value: string) => storage.setItem(key, value),
      removeItem: async (key: string) => {
        if (failRemove) throw new Error('clear_failed');
        await storage.removeItem(key);
      },
    }, { debounceMs: 5 });
    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const state = createGameReaderState(parsed.game, 0);
    await saveSharedGameSession({
      gameId: 'B',
      game: state.game,
      currentNodeId: null,
      activeLineNodeIds: state.activeLineNodeIds,
      boardFlipped: true,
      explorationOriginNodeId: null,
    });
    failRemove = true;
    await assert.rejects(() => clearSharedGameSession(), /clear_failed/);
    assert.equal(await loadSharedGameSession('B'), null);
    assert.equal(peekSharedGameSession(), null);
    assert.match((await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY)) ?? '', /"gameId":"B"/);
    failRemove = false;
    const flushed = await flushSharedGameSession();
    assert.equal(flushed, null);
    assert.equal(peekSharedGameSession(), null);
    assert.equal(await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY), null);
  });

  it('does not let a clear retry borrow the revision of a newer save', async () => {
    const storage = new MemoryKeyValueStorage();
    let failRemove = true;
    let failWrites = false;
    const removes: string[] = [];
    __setSharedGameSessionStorageForTests({
      getItem: (key: string) => storage.getItem(key),
      setItem: async (key: string, value: string) => {
        if (failWrites) throw new Error('IO-Z');
        await storage.setItem(key, value);
      },
      removeItem: async (key: string) => {
        removes.push('clear');
        if (failRemove) throw new Error('clear_failed');
        await storage.removeItem(key);
      },
    }, { debounceMs: 5 });
    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const state = createGameReaderState(parsed.game, 0);
    const base = {
      game: state.game,
      currentNodeId: null,
      activeLineNodeIds: state.activeLineNodeIds,
      explorationOriginNodeId: null,
    };
    await saveSharedGameSession({ ...base, gameId: 'X', boardFlipped: false });
    await assert.rejects(() => clearSharedGameSession(), /clear_failed/);
    failRemove = false;
    const flushing = flushSharedGameSession();
    await Promise.resolve();
    failWrites = true;
    const saving = saveSharedGameSession({ ...base, gameId: 'Z', boardFlipped: true });
    const settled = await Promise.allSettled([flushing, saving]);
    assert.equal(settled[1]?.status, 'rejected');
    failWrites = false;
    const recovered = await flushSharedGameSession();
    assert.equal(recovered?.gameId, 'Z');
    assert.equal(peekSharedGameSession()?.gameId, 'Z');
    assert.match((await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY)) ?? '', /"gameId":"Z"/);
    assert.ok(removes.length >= 1);
  });

  it('answers a logical read from the scheduled session without waiting for the debounce timer', async () => {
    const storage = new MemoryKeyValueStorage();
    __setSharedGameSessionStorageForTests(storage, { debounceMs: 300 });
    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const state = createGameReaderState(parsed.game, 1);
    const lines = [...state.activeLineNodeIds];
    scheduleSaveSharedGameSession({
      gameId: 'A',
      game: { ...state.game, id: 'A' },
      currentNodeId: state.currentNodeId,
      activeLineNodeIds: lines,
      boardFlipped: false,
      explorationOriginNodeId: null,
    });
    assert.equal(await loadSharedGameSession('B'), null);
    assert.equal((await loadSharedGameSession('A'))?.gameId, 'A');
    assert.equal(peekSharedGameSession('B'), null);
    lines.push('mutated');
    const flushed = await flushSharedGameSession();
    assert.equal(flushed?.activeLineNodeIds.includes('mutated'), false);
    assert.doesNotMatch((await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY)) ?? '', /mutated/);
    await clearSharedGameSession();
    assert.equal(await loadSharedGameSession('A'), null);
  });

  it('keeps a falsy write rejection visible until flush retries it', async () => {
    const storage = new MemoryKeyValueStorage();
    let writes = 0;
    __setSharedGameSessionStorageForTests({
      getItem: (key: string) => storage.getItem(key),
      setItem: async () => {
        writes += 1;
        throw null;
      },
      removeItem: (key: string) => storage.removeItem(key),
    }, { debounceMs: 5 });
    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const state = createGameReaderState(parsed.game, 1);
    await assert.rejects(() => saveSharedGameSession({
      gameId: state.game.id,
      game: state.game,
      currentNodeId: state.currentNodeId,
      activeLineNodeIds: state.activeLineNodeIds,
      boardFlipped: false,
      explorationOriginNodeId: null,
    }));
    await assert.rejects(() => flushSharedGameSession());
    assert.equal(writes, 2);
    assert.equal(peekSharedGameSession()?.gameId, state.game.id);
  });

  it('flushSharedGameSession writes pending debounce immediately', async () => {
    const storage = new MemoryKeyValueStorage();
    __setSharedGameSessionStorageForTests(storage, { debounceMs: 5000 });
    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const state = createGameReaderState(parsed.game, 1);
    scheduleSaveSharedGameSession({
      gameId: state.game.id,
      game: state.game,
      currentNodeId: state.currentNodeId,
      activeLineNodeIds: state.activeLineNodeIds,
      boardFlipped: false,
      explorationOriginNodeId: null,
    });
    assert.equal(await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY), null);
    await flushSharedGameSession();
    assert.ok(await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY));
  });

  it('flush waits for an in-flight write, its rejection, and a later save', async () => {
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let writes = 0;
    const storage = new MemoryKeyValueStorage();
    const delayed = {
      getItem: (key: string) => storage.getItem(key),
      setItem: async (key: string, value: string) => {
        writes += 1;
        if (writes === 1) {
          entered();
          await gate;
        }
        await storage.setItem(key, value);
      },
      removeItem: (key: string) => storage.removeItem(key),
    };
    __setSharedGameSessionStorageForTests(delayed, { debounceMs: 5 });
    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const state = createGameReaderState(parsed.game, 1);
    const first = {
      gameId: state.game.id,
      game: state.game,
      currentNodeId: state.currentNodeId,
      activeLineNodeIds: state.activeLineNodeIds,
      boardFlipped: false,
      explorationOriginNodeId: null,
    };
    scheduleSaveSharedGameSession(first);
    await started;
    let flushed = false;
    const flush = flushSharedGameSession().then((session) => {
      flushed = true;
      return session;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(flushed, false);
    assert.equal(await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY), null);
    release();
    const saved = await flush;
    assert.equal(flushed, true);
    assert.equal(saved?.boardFlipped, false);
    assert.match((await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY)) ?? '', /"boardFlipped":false/);

    let releaseSecond!: () => void;
    let enteredSecond!: () => void;
    const secondGate = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    const secondStarted = new Promise<void>((resolve) => {
      enteredSecond = resolve;
    });
    writes = 0;
    const rejecting = {
      getItem: (key: string) => storage.getItem(key),
      setItem: async () => {
        enteredSecond();
        await secondGate;
        throw new Error('write_failed');
      },
      removeItem: (key: string) => storage.removeItem(key),
    };
    __setSharedGameSessionStorageForTests(rejecting, { debounceMs: 5 });
    scheduleSaveSharedGameSession({ ...first, boardFlipped: true });
    await secondStarted;
    const failed = flushSharedGameSession();
    releaseSecond();
    await assert.rejects(failed, /write_failed/);

    let releaseThird!: () => void;
    let enteredThird!: () => void;
    const thirdGate = new Promise<void>((resolve) => {
      releaseThird = resolve;
    });
    const thirdStarted = new Promise<void>((resolve) => {
      enteredThird = resolve;
    });
    writes = 0;
    const ordered = {
      getItem: (key: string) => storage.getItem(key),
      setItem: async (key: string, value: string) => {
        writes += 1;
        if (writes === 1) {
          enteredThird();
          await thirdGate;
        }
        await storage.setItem(key, value);
      },
      removeItem: (key: string) => storage.removeItem(key),
    };
    __setSharedGameSessionStorageForTests(ordered, { debounceMs: 5 });
    scheduleSaveSharedGameSession({ ...first, boardFlipped: false });
    await thirdStarted;
    scheduleSaveSharedGameSession({ ...first, boardFlipped: true });
    const later = flushSharedGameSession();
    releaseThird();
    const latest = await later;
    assert.equal(latest?.boardFlipped, true);
    assert.match((await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY)) ?? '', /"boardFlipped":true/);
  });

  it('keeps a failed debounce write visible until flush persists it', async () => {
    const storage = new MemoryKeyValueStorage();
    let fail = true;
    let writes = 0;
    const flaky = {
      getItem: (key: string) => storage.getItem(key),
      setItem: async (key: string, value: string) => {
        writes += 1;
        if (fail) throw new Error('ENOSPC');
        await storage.setItem(key, value);
      },
      removeItem: (key: string) => storage.removeItem(key),
    };
    __setSharedGameSessionStorageForTests(flaky, { debounceMs: 5 });
    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const state = createGameReaderState(parsed.game, 1);
    scheduleSaveSharedGameSession({
      gameId: state.game.id,
      game: state.game,
      currentNodeId: state.currentNodeId,
      activeLineNodeIds: state.activeLineNodeIds,
      boardFlipped: true,
      explorationOriginNodeId: null,
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(writes, 1);
    assert.equal(await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY), null);
    await assert.rejects(() => flushSharedGameSession(), /ENOSPC/);
    assert.equal(writes, 2);
    assert.equal(peekSharedGameSession()?.boardFlipped, true);

    fail = false;
    const saved = await flushSharedGameSession();
    assert.equal(saved?.boardFlipped, true);
    assert.match((await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY)) ?? '', /"boardFlipped":true/);
  });

  it('rejects flush when the write fails during finalization or the database is locked', async () => {
    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const state = createGameReaderState(parsed.game, 1);
    const input = {
      gameId: state.game.id,
      game: state.game,
      currentNodeId: state.currentNodeId,
      activeLineNodeIds: state.activeLineNodeIds,
      boardFlipped: false,
      explorationOriginNodeId: null,
    };

    for (const reason of ['write_failed', 'database is locked']) {
      const storage = new MemoryKeyValueStorage();
      __setSharedGameSessionStorageForTests({
        getItem: (key: string) => storage.getItem(key),
        setItem: async () => {
          throw new Error(reason);
        },
        removeItem: (key: string) => storage.removeItem(key),
      }, { debounceMs: 5 });
      scheduleSaveSharedGameSession(input);
      await assert.rejects(() => flushSharedGameSession(), new RegExp(reason));
      assert.equal(await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY), null);
      await assert.rejects(() => flushSharedGameSession(), new RegExp(reason));
    }
  });
});

describe('exploration origin survival', () => {
  it('sets origin on first manual move and keeps it across further moves', () => {
    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;

    let state = createGameReaderState(parsed.game, 0);
    assert.equal(state.explorationOriginNodeId, null);

    state = goToNext(state); // e4
    const origin = state.currentNodeId;
    state = playMoveOnReader(state, 'b8', 'c6');
    assert.equal(state.explorationOriginNodeId, origin);
    const firstVar = state.currentNodeId;

    state = playMoveOnReader(state, 'b1', 'c3');
    assert.equal(state.explorationOriginNodeId, origin);
    assert.notEqual(state.currentNodeId, firstVar);
  });

  it('returnToExplorationOrigin keeps variations and origin', () => {
    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;

    let state = createGameReaderState(parsed.game, 0);
    state = goToNext(state);
    const origin = state.currentNodeId;
    state = playMoveOnReader(state, 'b8', 'c6');
    const varId = state.currentNodeId!;
    state = returnToExplorationOrigin(state);
    assert.equal(state.currentNodeId, origin);
    assert.equal(state.explorationOriginNodeId, origin);
    assert.ok(state.game.nodesById[varId]);
  });

  it('resets origin only when starting a new exploration after return', () => {
    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;

    let state = createGameReaderState(parsed.game, 0);
    state = goToNext(state);
    const firstOrigin = state.currentNodeId;
    state = playMoveOnReader(state, 'b8', 'c6');
    state = returnToExplorationOrigin(state);
    assert.equal(state.explorationOriginNodeId, firstOrigin);

    // New digression while sitting on origin → origin resets to this cursor.
    state = playMoveOnReader(state, 'g8', 'f6');
    assert.equal(state.explorationOriginNodeId, firstOrigin);
    assert.equal(state.game.nodesById[state.currentNodeId!]!.san, 'Nf6');
  });

  it('uses start sentinel when exploring from ply 0', () => {
    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;

    let state = createGameReaderState(parsed.game, 0);
    // Side root move: d4 instead of e4
    state = playMoveOnReader(state, 'd2', 'd4');
    assert.equal(state.explorationOriginNodeId, EXPLORATION_ORIGIN_START);
    assert.equal(state.game.nodesById[state.currentNodeId!]!.san, 'd4');
    assert.ok(state.game.rootIds.length >= 2);

    state = returnToExplorationOrigin(state);
    assert.equal(state.currentNodeId, null);
    assert.equal(state.currentPly, 0);
    assert.equal(state.explorationOriginNodeId, EXPLORATION_ORIGIN_START);
  });

  it('selects existing continuation instead of duplicating', () => {
    const parsed = parseReaderPgn(SHORT_PGN);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;

    let state = createGameReaderState(parsed.game, 0);
    const before = Object.keys(state.game.nodesById).length;
    state = playMoveOnReader(state, 'e2', 'e4');
    assert.equal(Object.keys(state.game.nodesById).length, before);
    assert.equal(state.currentSan, 'e4');
    // Existing main-line selection is not an exploration digression.
    assert.equal(state.explorationOriginNodeId, EXPLORATION_ORIGIN_START);
  });
});
