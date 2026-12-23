/**
 * Child probe for reader model progress. The parent kills this process if the
 * event loop stops making progress.
 */
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { parseReaderPgn } from '../../gameReader/parseReaderPgn.ts';
import { createGameReaderState } from '../../gameReader/gameReaderState.ts';
import {
  SharedGameSessionStore,
  type SharedGameSessionInput,
} from '../../gameReader/sharedReaderPosition.ts';

const PGN = `[White "A"]
[Black "B"]
[Result "*"]

1. e4 e5 *`;

function input(gameId: string, boardFlipped: boolean): SharedGameSessionInput {
  const parsed = parseReaderPgn(PGN);
  if (!parsed.ok) throw new Error('pgn');
  const game = { ...parsed.game, id: gameId };
  const state = createGameReaderState(game, 0);
  return {
    gameId,
    game: state.game,
    currentNodeId: state.currentNodeId,
    activeLineNodeIds: state.activeLineNodeIds,
    boardFlipped,
    explorationOriginNodeId: null,
  };
}

async function main(): Promise<void> {
  const storage = new MemoryKeyValueStorage();
  const store = new SharedGameSessionStore(storage);
  store.replaceStorageForTests(storage, { debounceMs: 40 });

  store.scheduleSaveSharedGameSession(input('A', true));
  if (await store.loadSharedGameSession('B') !== null) throw new Error('other_game');
  if ((await store.loadSharedGameSession('A'))?.gameId !== 'A') throw new Error('same_game');

  const saving = store.saveSharedGameSession(input('B', false));
  store.scheduleSaveSharedGameSession(input('C', true));
  const loading = store.loadSharedGameSession('C');
  await saving;
  if ((await loading)?.gameId !== 'C') throw new Error('overlap');
  const flushed = await store.flushSharedGameSession();
  if (flushed?.gameId !== 'C') throw new Error('flush');

  let failures = 0;
  store.replaceStorageForTests({
    getItem: (key) => storage.getItem(key),
    setItem: async () => {
      failures += 1;
      throw new Error('repeat_fault');
    },
    removeItem: (key) => storage.removeItem(key),
  }, { debounceMs: 20 });
  store.scheduleSaveSharedGameSession(input('D', false));
  await assertReject(() => store.flushSharedGameSession());
  await assertReject(() => store.flushSharedGameSession());
  if (failures < 2) throw new Error('repeated_failure_hidden');

  store.replaceStorageForTests(storage, { debounceMs: 20 });
  await store.saveSharedGameSession(input('E', true));
  store.beginClosing();
  await store.flushSharedGameSession();
  store.cancelClosing();
  await store.clearSharedGameSession();
  if (await store.loadSharedGameSession('E') !== null) throw new Error('clear');
  store.retire();
  process.stdout.write('reader-model-progress-ok\n');
}

async function assertReject(work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
  } catch {
    return;
  }
  throw new Error('expected_rejection');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
