import type { ImportedChessGame } from '../types.ts';
import type { StoredGameRecord } from './types.ts';
import { sha256Hex } from './fingerprints.ts';

/** Durable fields that the SQL row keeps beyond the imported PGN view. */
export type DurableImportGame = ImportedChessGame & {
  revision?: number;
  platform?: StoredGameRecord['platform'];
  externalId?: string | null;
  unknownFields?: Record<string, unknown>;
  annotations?: StoredGameRecord['annotations'];
};

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const item = (value as Record<string, unknown>)[key];
      if (item === undefined) continue;
      out[key] = canonical(item);
    }
    return out;
  }
  return value ?? null;
}

function headersOf(game: ImportedChessGame) {
  return canonical(game.headers ?? {});
}

function movesOf(game: ImportedChessGame) {
  return (game.moves ?? []).map((move) => ({
    ply: move.ply,
    san: move.san,
    fenAfter: move.fenAfter,
    comment: move.comment ?? null,
    clock: move.clock ?? null,
    nags: move.nags ?? null,
  }));
}

function annotationsOf(game: DurableImportGame) {
  const annotations = game.annotations;
  if (!annotations) return null;
  return annotations
    .map((annotation) => ({
      kind: annotation.kind,
      payload: canonical(annotation.payload),
      updatedAt: annotation.updatedAt,
    }))
    .sort((a, b) => a.kind.localeCompare(b.kind));
}

/**
 * Durable import identity.
 * Derived fingerprints are excluded. updatedAt is excluded when the caller omitted it,
 * because the store then assigns the insertion time.
 */
export function durableImportIdentity(game: DurableImportGame, folderId: string | null) {
  return {
    id: game.id,
    displayName: game.displayName ?? null,
    folderId,
    headers: headersOf(game),
    initialFen: game.initialFen,
    moves: movesOf(game),
    hasVariations: Boolean(game.hasVariations),
    source: {
      fileName: game.source?.fileName ?? null,
      importedAt: game.source?.importedAt ?? null,
      rawPgn: game.source?.rawPgn ?? null,
    },
    platform: game.platform ?? null,
    externalId: game.externalId ?? null,
    unknownFields: canonical(game.unknownFields ?? null),
    analysis: canonical(game.analysis ?? null),
    annotations: annotationsOf(game),
    revision: 1,
    updatedAt: game.updatedAt ?? null,
  };
}

export function storedImportIdentity(game: StoredGameRecord, incoming: ImportedChessGame) {
  const identity = durableImportIdentity(
    {
      ...game,
      displayName: game.displayName,
      folderId: game.folderId ?? null,
      platform: game.platform ?? null,
      externalId: game.externalId ?? null,
      unknownFields: game.unknownFields,
      analysis: game.analysis,
      annotations: game.annotations,
    },
    game.folderId ?? null,
  );
  if (incoming.updatedAt == null) identity.updatedAt = null;
  identity.revision = game.revision;
  return identity;
}

export async function importDigest(games: DurableImportGame[], folders: Array<string | null>) {
  return sha256Hex(
    JSON.stringify(games.map((game, index) => durableImportIdentity(game, folders[index] ?? null))),
  );
}

export function sameDurableImport(
  stored: StoredGameRecord,
  incoming: DurableImportGame,
  folderId: string | null,
) {
  return (
    JSON.stringify(storedImportIdentity(stored, incoming)) ===
    JSON.stringify(durableImportIdentity(incoming, folderId))
  );
}
