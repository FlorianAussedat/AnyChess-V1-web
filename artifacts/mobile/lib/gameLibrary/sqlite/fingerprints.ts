/**
 * Multi-level fingerprints for product-safe deduplication.
 * A moves-only match must never overwrite an annotated game.
 */
import { createHash } from 'node:crypto';
import type { ImportedChessGame, ImportedGameHeaders } from '../types.ts';
import { fingerprintGame } from '../importPgnGames.ts';

export type DuplicateRelation =
  | 'identical'
  | 'same_moves_different_annotations'
  | 'same_game_multi_platform'
  | 'same_initial_position_different_games'
  | 'fingerprint_collision'
  | 'reimport_locally_modified'
  | 'distinct';

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function movesFingerprint(initialFen: string, sans: readonly string[]): string {
  return sha256Hex(`${initialFen}\n${sans.join(' ')}`);
}

export function contentFingerprint(
  headers: ImportedGameHeaders,
  initialFen: string,
  sans: readonly string[],
): string {
  return fingerprintGame(headers, initialFen, sans);
}

export function annotationFingerprint(input: {
  rawPgn?: string;
  moves: ReadonlyArray<{ comment?: string; nags?: string[]; clock?: string }>;
  annotationsPayload?: string;
}): string {
  const moveBits = input.moves
    .map((m) => `${m.comment ?? ''}|${(m.nags ?? []).join(',')}|${m.clock ?? ''}`)
    .join('\n');
  return sha256Hex(
    `${input.rawPgn ?? ''}\n${moveBits}\n${input.annotationsPayload ?? ''}`,
  );
}

export function fingerprintsForGame(game: ImportedChessGame): {
  moves: string;
  content: string;
  annotation: string;
  rawPgnSha256: string;
} {
  const sans = game.moves.map((m) => m.san);
  return {
    moves: movesFingerprint(game.initialFen, sans),
    content: contentFingerprint(game.headers, game.initialFen, sans),
    annotation: annotationFingerprint({
      rawPgn: game.source.rawPgn,
      moves: game.moves,
    }),
    rawPgnSha256: sha256Hex(game.source.rawPgn ?? ''),
  };
}

export function classifyDuplicate(
  candidate: {
    moves: string;
    content: string;
    annotation: string;
    rawPgnSha256: string;
    platform?: string | null;
    externalId?: string | null;
    initialFen: string;
    revision?: number;
  },
  existing: {
    moves: string;
    content: string;
    annotation: string;
    rawPgnSha256: string;
    platform?: string | null;
    externalId?: string | null;
    initialFen: string;
    revision?: number;
  },
): DuplicateRelation {
  if (
    candidate.content === existing.content &&
    candidate.annotation === existing.annotation &&
    candidate.rawPgnSha256 === existing.rawPgnSha256
  ) {
    return 'identical';
  }
  if (
    candidate.externalId &&
    existing.externalId &&
    candidate.externalId === existing.externalId &&
    candidate.platform &&
    existing.platform &&
    candidate.platform !== existing.platform
  ) {
    return 'same_game_multi_platform';
  }
  if (candidate.moves === existing.moves && candidate.annotation !== existing.annotation) {
    return 'same_moves_different_annotations';
  }
  if (
    candidate.content === existing.content &&
    candidate.annotation !== existing.annotation
  ) {
    return 'reimport_locally_modified';
  }
  if (
    candidate.moves === existing.moves &&
    candidate.content !== existing.content
  ) {
    // Same move sequence but different headers → collision risk for moves-only keys.
    return 'fingerprint_collision';
  }
  if (
    candidate.initialFen === existing.initialFen &&
    candidate.moves !== existing.moves
  ) {
    return 'same_initial_position_different_games';
  }
  return 'distinct';
}

/** Never allow a moves-only match to replace a game that still has richer annotations. */
export function mayOverwriteWithMovesOnlyMatch(
  existingAnnotationFp: string,
  incomingAnnotationFp: string,
  emptyAnnotationFp: string,
): boolean {
  if (existingAnnotationFp === incomingAnnotationFp) return true;
  if (existingAnnotationFp !== emptyAnnotationFp && incomingAnnotationFp === emptyAnnotationFp) {
    return false;
  }
  return false;
}
