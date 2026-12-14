/**
 * Multi-level fingerprints for product-safe deduplication.
 * A moves-only match must never overwrite an annotated game.
 *
 * Digests use personalBackup/integrity sha256Hex (WebCrypto / expo-crypto / Node) —
 * never a static node:crypto import in the mobile graph.
 */
import { sha256Hex as integritySha256Hex } from '../../personalBackup/integrity.ts';
import type { ImportedChessGame, ImportedGameHeaders } from '../types.ts';
import { fingerprintGame } from '../importPgnGames.ts';
import type { StoredGameAnnotation, StoredGameRecord } from './types.ts';
import { getActivePerfProbe } from '../../storageLab/perfProbe.ts';

export type DuplicateRelation =
  | 'identical'
  | 'same_moves_different_annotations'
  | 'same_game_multi_platform'
  | 'same_initial_position_different_games'
  | 'fingerprint_collision'
  | 'reimport_locally_modified'
  | 'distinct';

/** UTF-8 SHA-256 hex — identical digests across RN / Node / web. */
export async function sha256Hex(text: string): Promise<string> {
  const probe = getActivePerfProbe();
  if (!probe) return integritySha256Hex(text);
  // Lab-only timing wrap — digest bytes and algorithm unchanged.
  return probe.span('sha256', () => integritySha256Hex(text));
}

export async function movesFingerprint(
  initialFen: string,
  sans: readonly string[],
): Promise<string> {
  return sha256Hex(`${initialFen}\n${sans.join(' ')}`);
}

export function contentFingerprint(
  headers: ImportedGameHeaders,
  initialFen: string,
  sans: readonly string[],
): string {
  return fingerprintGame(headers, initialFen, sans);
}

function stableAnnotationsPayload(
  annotations: readonly StoredGameAnnotation[] | undefined,
): string {
  if (!annotations?.length) return '';
  const sorted = [...annotations].sort((a, b) =>
    a.kind === b.kind ? a.updatedAt - b.updatedAt : a.kind.localeCompare(b.kind),
  );
  return JSON.stringify(
    sorted.map((a) => ({
      kind: a.kind,
      payload: a.payload,
      updatedAt: a.updatedAt,
    })),
  );
}

export async function annotationFingerprint(input: {
  rawPgn?: string;
  moves: ReadonlyArray<{ comment?: string; nags?: string[]; clock?: string }>;
  annotations?: readonly StoredGameAnnotation[];
  analysis?: unknown;
  unknownFields?: unknown;
  hasVariations?: boolean;
}): Promise<string> {
  const moveBits = input.moves
    .map((m) => `${m.comment ?? ''}|${(m.nags ?? []).join(',')}|${m.clock ?? ''}`)
    .join('\n');
  return sha256Hex(
    [
      input.rawPgn ?? '',
      moveBits,
      stableAnnotationsPayload(input.annotations),
      JSON.stringify(input.analysis ?? null),
      JSON.stringify(input.unknownFields ?? null),
      input.hasVariations ? '1' : '0',
    ].join('\n'),
  );
}

// One instance per migration batch, never shared with verification.
// Cache only immutable SHA input strings, not game ids or mutable records.
export function projectionFingerprints() {
  const cache = new Map<string, string>();
  return async (game: StoredGameRecord) => {
    const run = () => projection(game, cache);
    const probe = getActivePerfProbe();
    return probe ? probe.span('fingerprints', run) : run();
  };
}

async function projection(game: ImportedChessGame | StoredGameRecord, cache?: Map<string, string>) {
  const stored = game as StoredGameRecord;
  const sans = game.moves.map((m) => m.san);
  const annotation = await annotationFingerprint({
    rawPgn: game.source.rawPgn,
    moves: game.moves,
    annotations: stored.annotations,
    analysis: stored.analysis ?? game.analysis,
    unknownFields: stored.unknownFields,
    hasVariations: game.hasVariations,
  });
  const content = contentFingerprint(game.headers, game.initialFen, sans);
  const key = game.initialFen + '\n' + sans.join(' ');
  const moves = cache?.get(key) ?? (await sha256Hex(key));
  cache?.set(key, moves);
  const rawPgnSha256 = await sha256Hex(game.source.rawPgn ?? '');
  return { moves, content, annotation, rawPgnSha256 };
}

export async function fingerprintsForGame(game: ImportedChessGame | StoredGameRecord): Promise<{
  moves: string;
  content: string;
  annotation: string;
  rawPgnSha256: string;
  identity: string;
}> {
  const run = async () => {
    const stored = game as StoredGameRecord;
    const { moves, content, annotation, rawPgnSha256 } = await projection(game);
    // Full identity: never claim identical on incomplete fingerprints alone.
    const identity = await sha256Hex(
      [
        content,
        annotation,
        rawPgnSha256,
        stored.platform ?? '',
        stored.externalId ?? '',
        game.displayName ?? '',
        game.folderId ?? '',
        JSON.stringify(game.headers),
        JSON.stringify(game.moves),
      ].join('\n'),
    );
    return { moves, content, annotation, rawPgnSha256, identity };
  };
  const probe = getActivePerfProbe();
  if (!probe) return run();
  return probe.span('fingerprints', run);
}

export function classifyDuplicate(
  candidate: {
    moves: string;
    content: string;
    annotation: string;
    rawPgnSha256: string;
    identity?: string;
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
    identity?: string;
    platform?: string | null;
    externalId?: string | null;
    initialFen: string;
    revision?: number;
  },
): DuplicateRelation {
  // Strict identity only — never claim identical from a subset of fingerprints.
  if (
    candidate.identity &&
    existing.identity &&
    candidate.identity === existing.identity
  ) {
    return 'identical';
  }
  // Content/annotation/rawPgn match without a matching identity is a divergence
  // (folder, provenance, displayName, headers/moves serialization, etc.).
  if (
    candidate.content === existing.content &&
    candidate.annotation === existing.annotation &&
    candidate.rawPgnSha256 === existing.rawPgnSha256 &&
    candidate.identity &&
    existing.identity &&
    candidate.identity !== existing.identity
  ) {
    return 'reimport_locally_modified';
  }
  // External ids are platform-qualified — never equate across platforms.
  if (
    candidate.externalId &&
    existing.externalId &&
    candidate.externalId === existing.externalId &&
    candidate.platform &&
    existing.platform &&
    candidate.platform === existing.platform
  ) {
    if (
      candidate.identity &&
      existing.identity &&
      candidate.identity === existing.identity
    ) {
      return 'identical';
    }
    if (
      candidate.annotation !== existing.annotation ||
      candidate.rawPgnSha256 !== existing.rawPgnSha256 ||
      candidate.content !== existing.content ||
      (candidate.identity &&
        existing.identity &&
        candidate.identity !== existing.identity)
    ) {
      return 'reimport_locally_modified';
    }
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
  if (
    existingAnnotationFp !== emptyAnnotationFp &&
    incomingAnnotationFp === emptyAnnotationFp
  ) {
    return false;
  }
  return false;
}

export async function emptyAnnotationFp(): Promise<string> {
  return annotationFingerprint({ moves: [] });
}
