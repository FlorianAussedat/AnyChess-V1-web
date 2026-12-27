/**
 * Persist a working analyzer game into the game library.
 * Default destination is the system “À classer” folder.
 * Empty / FEN-only games are allowed — importPgnGames rejects zero-move PGNs.
 */
import { serializeReaderGamePgn } from '../analysis/exportEnrichedPgn.ts';
import { readerGameFromImported } from '../gameReader/parseReaderPgn.ts';
import { mainLineNodeIds, readerTreeSignature, setReaderNodeComment } from '../gameReader/readerEdits.ts';
import type { ReaderGame, ReaderNode } from '../gameReader/types.ts';
import { extractClkFromComment } from './clk.ts';
import { contentHash, editableGameLibrary, gameContentStamp } from './gameContent.ts';
import { fingerprintGame } from './importPgnGames.ts';
import { GameLibraryStore } from './GameLibraryStore.ts';
import { getActiveGameLibraryStore } from './activeLibraryStore.ts';
import { normalizeMoveComment } from './mainLineComments.ts';
import type { ImportedChessGame, ImportedGameHeaders, ImportedGameMove } from './types.ts';

function mainLineMoves(game: ReaderGame): ImportedGameMove[] {
  const moves: ImportedGameMove[] = [];
  let id: string | null = game.rootIds[0] ?? null;
  while (id) {
    const node: ReaderNode | undefined = game.nodesById[id];
    if (!node) break;
    moves.push({
      ply: moves.length + 1,
      san: node.san,
      fenAfter: node.fenAfter,
      comment: node.comment,
      nags: node.nags,
    });
    id = node.childIds[0] ?? null;
  }
  return moves;
}

function newGameId(): string {
  return `game_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function fullHeaders(game: ReaderGame): ImportedGameHeaders {
  return { ...game.headers, result: game.headers.result ?? game.result };
}

/**
 * Reader view of a library game. Main-line comments come from the stored
 * moves, which are their authority.
 */
export function libraryReaderGame(game: ImportedChessGame): ReaderGame {
  const reader = readerGameFromImported({
    id: game.id,
    fingerprint: game.fingerprint,
    headers: game.headers,
    initialFen: game.initialFen,
    moves: game.moves,
    hasVariations: game.hasVariations,
    rawPgn: game.source.rawPgn,
    source: game.source,
  });
  const ids = mainLineNodeIds(reader);
  if (ids.length !== game.moves.length) return stampLibraryReaderGame(reader, game);
  const nodesById = { ...reader.nodesById };
  ids.forEach((id, index) => {
    const node = nodesById[id]!;
    const stored = game.moves[index]!.comment?.trim() ? game.moves[index]!.comment : undefined;
    if ((node.comment ?? '').trim() === (stored ?? '').trim()) return;
    const next = { ...node, comment: stored };
    if (!stored) delete next.comment;
    nodesById[id] = next;
  });
  return stampLibraryReaderGame({
    ...reader,
    nodesById,
    moves: reader.moves.map((move) => (move.nodeId && nodesById[move.nodeId] ? { ...move, comment: nodesById[move.nodeId]!.comment } : move)),
  }, game);
}

const treeHash = (game: ReaderGame) => contentHash(readerTreeSignature(game, { mainComments: true }));

/** Marks a reader tree as being in step with the stored library game. */
export function stampLibraryReaderGame(reader: ReaderGame, stored: ImportedChessGame, base: ReaderGame = reader): ReaderGame {
  return { ...reader, libraryStamp: gameContentStamp(stored), libraryBase: treeHash(base) };
}

export function hasUnsavedReaderEdits(reader: ReaderGame): boolean {
  return reader.libraryBase !== undefined && reader.libraryBase !== treeHash(reader);
}

/** Binds a just-saved reader tree to its library game when both describe the same moves and comments. */
export function bindSavedReaderGame(reader: ReaderGame, stored: ImportedChessGame): ReaderGame | null {
  const base = libraryReaderGame(stored);
  const aligned: ReaderGame = { ...reader, headers: base.headers, result: base.result, initialFen: base.initialFen };
  if (reader.initialFen !== base.initialFen || treeHash(aligned) !== base.libraryBase) return null;
  return { ...aligned, rawPgn: base.rawPgn, source: base.source, libraryStamp: base.libraryStamp, libraryBase: base.libraryBase };
}

/**
 * Chooses between a resumed reader session and the library game.
 * When the library changed since the session was loaded, the library wins
 * unless the session holds edits that were never saved.
 */
export function resumeLibraryReaderGame(session: ReaderGame, stored: ImportedChessGame): ReaderGame {
  const fresh = libraryReaderGame(stored);
  if (session.libraryStamp === fresh.libraryStamp) return session;
  if (session.libraryStamp === undefined || hasUnsavedReaderEdits(session)) return session;
  return fresh;
}

export type ReaderSaveOutcome = { game: ImportedChessGame; changed: boolean };

/** Writes the edits of a reader game back into the library game it came from. */
export async function updateReaderGameInLibrary(input: {
  gameId: string;
  game: ReaderGame;
  store?: GameLibraryStore;
}): Promise<ReaderSaveOutcome | null> {
  const store = input.store ?? getActiveGameLibraryStore();
  const editable = editableGameLibrary(store);
  if (!editable) return null;
  const stored = await store.getGame(input.gameId);
  if (!stored) return null;
  const stamp = gameContentStamp(stored);
  const base = libraryReaderGame(stored);
  if (readerTreeSignature(base, { mainComments: true }) === readerTreeSignature(input.game, { mainComments: true })) {
    return { game: stored, changed: false };
  }
  const expectedStamp = input.game.libraryStamp ?? stamp;
  if (expectedStamp !== stamp) throw new Error('sqlitepreview_game_changed');
  const structureChanged = readerTreeSignature(base, { mainComments: false }) !== readerTreeSignature(input.game, { mainComments: false });
  const ids = mainLineNodeIds(input.game);
  const commentAt = (index: number, previous: string | undefined) => {
    const text = input.game.nodesById[ids[index]!]!.comment ?? '';
    if ((previous ?? '').trim() === text.trim()) return previous;
    return normalizeMoveComment(text) || undefined;
  };
  const line = mainLineMoves(input.game);
  let shared = 0;
  if (stored.initialFen === input.game.initialFen) {
    while (shared < line.length && stored.moves[shared]?.san === line[shared]!.san) shared++;
  }
  const moves: ImportedGameMove[] = structureChanged
    ? line.map((move, index) => {
        const same = index < shared ? stored.moves[index] : undefined;
        const comment = commentAt(index, same?.comment);
        const clock = same && comment === same.comment ? same.clock : extractClkFromComment(comment);
        const next: ImportedGameMove = { ...same, ...move, comment, clock };
        if (!comment) delete next.comment;
        if (!next.clock) delete next.clock;
        if (!next.nags) delete next.nags;
        return next;
      })
    : stored.moves.map((move, index) => {
        const comment = commentAt(index, move.comment);
        const next = { ...move, comment };
        if (!comment) delete next.comment;
        return next;
      });
  const rawPgn = structureChanged
    ? serializeReaderGamePgn({ ...input.game, rawPgn: stored.source.rawPgn }, { includeEvals: false, includeBest: false, preserveHeaders: true })
    : stored.source.rawPgn ?? '';
  const hasVariations = input.game.rootIds.length > 1 || Object.values(input.game.nodesById).some((n) => n.childIds.length > 1);
  const game = await editable.updateGameContent(input.gameId, {
    headers: structureChanged ? { ...stored.headers, ...fullHeaders(input.game) } : stored.headers,
    initialFen: input.game.initialFen,
    moves,
    hasVariations: structureChanged ? hasVariations : stored.hasVariations,
    rawPgn,
    structureChanged,
    expectedStamp,
  });
  return game ? { game, changed: true } : null;
}

/** Path of SAN moves leading to a node, used to find the same move in another tree. */
function pathTo(game: ReaderGame, nodeId: string): string[] | null {
  const path: string[] = [];
  let node = game.nodesById[nodeId];
  if (!node) return null;
  while (node) {
    path.push(node.san);
    if (!node.parentId) break;
    node = game.nodesById[node.parentId]!;
  }
  return path.reverse();
}

function nodeAt(game: ReaderGame, path: readonly string[]): string | null {
  let ids = game.rootIds;
  let found: string | null = null;
  for (const san of path) {
    found = ids.find((id) => game.nodesById[id]?.san === san) ?? null;
    if (!found) return null;
    ids = game.nodesById[found]!.childIds;
  }
  return found;
}

/**
 * Stores one comment edit without saving the other local exploration of the
 * reader. Returns null when the move itself is not stored yet.
 */
export async function saveReaderComment(input: {
  gameId: string;
  game: ReaderGame;
  nodeId: string;
  comment: string;
  store?: GameLibraryStore;
}): Promise<ReaderSaveOutcome | null> {
  const store = input.store ?? getActiveGameLibraryStore();
  if (!editableGameLibrary(store)) return null;
  const stored = await store.getGame(input.gameId);
  if (!stored) return null;
  const stamp = gameContentStamp(stored);
  if (input.game.libraryStamp !== undefined && input.game.libraryStamp !== stamp) throw new Error('sqlitepreview_game_changed');
  const path = pathTo(input.game, input.nodeId);
  const base = libraryReaderGame(stored);
  const target = path ? nodeAt(base, path) : null;
  if (!target) return null;
  return updateReaderGameInLibrary({ gameId: input.gameId, game: setReaderNodeComment(base, target, input.comment), store });
}

export async function saveReaderGameToLibrary(input: {
  game: ReaderGame;
  displayName?: string;
  folderId?: string | null;
  store?: GameLibraryStore;
  /** Library game this reader game was opened from or saved as. */
  libraryId?: string | null;
}): Promise<ImportedChessGame | null> {
  const store = input.store ?? getActiveGameLibraryStore();
  const editable = editableGameLibrary(store);
  if (editable && input.libraryId) {
    const updated = await updateReaderGameInLibrary({ gameId: input.libraryId, game: input.game, store });
    if (updated) return updated.game;
  }
  const folderId = input.folderId ?? (await store.getUnfiledFolderId());
  const pgnText = serializeReaderGamePgn(input.game, {
    includeEvals: false,
    includeBest: false,
    keepAllHeaders: Boolean(editable),
  });
  const moves = editable
    ? mainLineMoves(input.game).map((m) => {
        const clock = extractClkFromComment(m.comment);
        return clock ? { ...m, clock } : m;
      })
    : mainLineMoves(input.game);
  const headers = editable
    ? fullHeaders(input.game)
    : {
        white: input.game.headers.white,
        black: input.game.headers.black,
        result: input.game.headers.result ?? input.game.result,
        event: input.game.headers.event,
        site: input.game.headers.site,
        date: input.game.headers.date,
        eco: input.game.headers.eco,
        opening: input.game.headers.opening,
      };
  const fingerprint = fingerprintGame(
    headers,
    input.game.initialFen,
    moves.map((m) => m.san),
  );
  const existing = (await store.getSnapshot()).games.find(
    (g) => g.fingerprint === fingerprint,
  );
  if (existing) return existing;

  const imported: ImportedChessGame = {
    id: input.game.id.startsWith('game_') ? input.game.id : newGameId(),
    fingerprint,
    headers,
    initialFen: input.game.initialFen,
    moves,
    hasVariations: input.game.hasVariations,
    folderId,
    displayName: input.displayName,
    source: {
      importedAt: Date.now(),
      rawPgn: pgnText,
    },
  };
  await store.addGames([imported]);
  return (await store.getGame(imported.id)) ?? imported;
}
