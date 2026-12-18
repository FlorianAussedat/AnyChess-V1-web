/**
 * Save a finished game into the library and build the unified analyzer route.
 * Prefer `/parties/analyzer` over the legacy `/parties/[gameId]` redirect.
 */
import { GameLibraryStore } from './GameLibraryStore.ts';
import { getActiveGameLibraryStore } from './activeLibraryStore.ts';
import { fingerprintGame, importPgnGames } from './importPgnGames.ts';
import type { ImportedChessGame } from './types.ts';

export type AnalyzerRouteParams = {
  gameId: string;
  tab?: string;
  flipped?: string;
  nodeId?: string;
  source?: string;
};

export type AnalyzerHref = {
  pathname: '/parties/analyzer';
  params: AnalyzerRouteParams;
};

export function buildAnalyzerHref(
  gameId: string,
  options?: {
    flipped?: boolean;
    tab?: string;
    nodeId?: string;
    source?: string;
  },
): AnalyzerHref {
  const params: AnalyzerRouteParams = { gameId };
  if (options?.tab) params.tab = options.tab;
  if (options?.flipped) params.flipped = '1';
  if (options?.nodeId) params.nodeId = options.nodeId;
  if (options?.source) params.source = options.source;
  return { pathname: '/parties/analyzer', params };
}

async function resolveImportedGame(
  store: GameLibraryStore,
  pgnText: string,
  fileName: string | undefined,
  displayName: string | undefined,
): Promise<ImportedChessGame | null> {
  const dry = importPgnGames(pgnText, { fileName });
  const candidate = dry.imported[0];
  if (!candidate) return null;

  const imported = await store.importPgnText(pgnText, fileName, {
    displayNames: displayName ? { 0: displayName } : undefined,
  });
  if (imported.imported[0]) return imported.imported[0];

  // Duplicate fingerprint: open the existing library entry.
  const fp =
    candidate.fingerprint ||
    fingerprintGame(
      candidate.headers,
      candidate.initialFen,
      candidate.moves.map((m) => m.san),
    );
  try {
    const snap = await store.getSnapshot();
    return snap.games.find((g) => g.fingerprint === fp) ?? null;
  } catch {
    // Published SQLite may refuse a full snapshot; page the unfiled folder.
    if (!store.isPublishedSqlite) return null;
    let cursor: string | null = null;
    for (let page = 0; page < 40; page += 1) {
      const batch = await store.browse(undefined, cursor, '');
      const hit = batch.games.find((g) => g.fingerprint === fp);
      if (hit) return hit;
      if (!batch.nextCursor) break;
      cursor = batch.nextCursor;
    }
    return null;
  }
}

/**
 * Import (or reuse) a PGN in GameLibraryStore and return the analyzer href.
 */
export async function openPgnInAnalyzer(input: {
  pgnText: string;
  fileName?: string;
  displayName?: string;
  flipped?: boolean;
  tab?: string;
  nodeId?: string;
  source?: string;
  store?: GameLibraryStore;
}): Promise<{ gameId: string; href: AnalyzerHref; game: ImportedChessGame } | null> {
  const store = input.store ?? getActiveGameLibraryStore();
  const game = await resolveImportedGame(
    store,
    input.pgnText,
    input.fileName,
    input.displayName,
  );
  if (!game) return null;
  return {
    gameId: game.id,
    game,
    href: buildAnalyzerHref(game.id, {
      flipped: input.flipped,
      tab: input.tab ?? 'analysis',
      nodeId: input.nodeId,
      source: input.source,
    }),
  };
}
