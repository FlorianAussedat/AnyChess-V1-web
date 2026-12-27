import type { ImportedChessGame, ImportedGameMove } from './types.ts';

/** Replacement content of a stored game, produced by the reader. */
export type GameContentUpdate = {
  headers: ImportedChessGame['headers'];
  initialFen: string;
  moves: ImportedGameMove[];
  hasVariations: boolean;
  rawPgn: string;
  /** False when only main-line comments changed. */
  structureChanged: boolean;
  /** Content stamp the reader started from. A different stored stamp refuses the write. */
  expectedStamp?: string;
};

/** Identity of the stored content of a game, used to detect a concurrent change. */
export function gameContentStamp(game: Pick<ImportedChessGame, 'headers' | 'initialFen' | 'moves' | 'hasVariations' | 'source'>): string {
  return contentHash(JSON.stringify([game.headers, game.initialFen, game.moves, game.hasVariations, game.source.rawPgn ?? '']));
}

export function contentHash(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x85ebca6b);
  }
  return `${text.length.toString(36)}-${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}


/** Capability of a library store that can rewrite the content of a stored game. */
export type EditableGameLibrary = {
  updateGameContent(gameId: string, update: GameContentUpdate): Promise<ImportedChessGame | null>;
  subscribeChanges(listener: () => void): () => void;
};

export function editableGameLibrary(store: object): EditableGameLibrary | null {
  const candidate = store as Partial<EditableGameLibrary>;
  return typeof candidate.updateGameContent === 'function' && typeof candidate.subscribeChanges === 'function'
    ? (store as EditableGameLibrary)
    : null;
}
