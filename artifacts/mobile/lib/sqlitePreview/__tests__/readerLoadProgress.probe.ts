/**
 * Child probe for reader load progress. The parent kills this process if it
 * does not exit. A same-thread timeout cannot detect a starved timer.
 */
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { parseReaderPgn } from '../../gameReader/parseReaderPgn.ts';
import { createGameReaderState } from '../../gameReader/gameReaderState.ts';
import {
  __resetSharedGameSessionForTests,
  __setSharedGameSessionStorageForTests,
  clearSharedGameSession,
  flushSharedGameSession,
  loadSharedGameSession,
  scheduleSaveSharedGameSession,
  SHARED_GAME_SESSION_STORAGE_KEY,
} from '../../gameReader/sharedReaderPosition.ts';

const PGN = `[White "A"]
[Black "B"]
[Result "*"]

1. e4 e5 *`;

async function main(): Promise<void> {
  const storage = new MemoryKeyValueStorage();
  __setSharedGameSessionStorageForTests(storage, { debounceMs: 300 });
  const parsed = parseReaderPgn(PGN);
  if (!parsed.ok) throw new Error('pgn');
  const state = createGameReaderState(parsed.game, 0);
  const input = {
    gameId: 'A',
    game: { ...state.game, id: 'A' },
    currentNodeId: state.currentNodeId,
    activeLineNodeIds: state.activeLineNodeIds,
    boardFlipped: false,
    explorationOriginNodeId: null,
  };
  scheduleSaveSharedGameSession(input);
  const other = await loadSharedGameSession('B');
  if (other !== null) throw new Error('expected_other_game_absent');
  const same = await loadSharedGameSession('A');
  if (same?.gameId !== 'A') throw new Error('expected_scheduled_game');
  await new Promise((resolve) => setTimeout(resolve, 450));
  const raw = await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY);
  if (!raw || !raw.includes('"gameId":"A"')) throw new Error('timer_did_not_persist');
  await clearSharedGameSession();
  const cleared = await loadSharedGameSession('A');
  if (cleared !== null) throw new Error('expected_cleared');
  scheduleSaveSharedGameSession({ ...input, gameId: 'A', boardFlipped: true });
  if ((await loadSharedGameSession('A'))?.boardFlipped !== true) throw new Error('expected_rescheduled');
  await flushSharedGameSession();
  const persisted = await storage.getItem(SHARED_GAME_SESSION_STORAGE_KEY);
  if (!persisted || !persisted.includes('"boardFlipped":true')) throw new Error('flush_did_not_persist');
  __resetSharedGameSessionForTests();
  process.stdout.write('reader-load-progress-ok\n');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
