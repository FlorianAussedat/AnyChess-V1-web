/**
 * When chess content of a line changes, keep annotations whose chess prefix
 * still matches; drop those whose path no longer exists.
 *
 * Annotations live in PGN comments (text + %cal/%csl). We compare main-line
 * English SANs before/after and retain comment text only on shared prefix plies.
 */
import { parseReaderPgn } from '../gameReader/parseReaderPgn.ts';
import type { ReaderGame, ReaderNode } from '../gameReader/types.ts';
import { serializeOpeningPgn } from '../openingStudy/serializeOpeningPgn.ts';
import { parsePgn } from './pgnParser.ts';
import {
  openingChessIdentityFromPgn,
} from './openingChessIdentity.ts';

export type AnnotationIntegrityReport = {
  /** Shared main-line ply count that still matches. */
  sharedPrefixPlies: number;
  /** Comments / board marks that lived past the shared prefix and were dropped. */
  droppedAnnotationCount: number;
  /** True when any annotation was removed because the path diverged. */
  lostAnnotations: boolean;
  /** Rewritten PGN with incompatible annotations stripped from divergent plies. */
  pgnText: string;
};

function mainNodeIds(game: ReaderGame): string[] {
  if (game.moves.length > 0 && game.moves.every((m) => m.nodeId)) {
    return game.moves.map((m) => m.nodeId!).filter(Boolean);
  }
  const ids: string[] = [];
  let childIds = game.rootIds;
  while (childIds[0]) {
    const id = childIds[0];
    ids.push(id);
    const node = game.nodesById[id];
    if (!node) break;
    childIds = node.childIds;
  }
  return ids;
}

function nodeHasAnnotation(node: ReaderNode | undefined): boolean {
  if (!node) return false;
  if (node.comment?.trim()) return true;
  if (node.commentBefore?.trim()) return true;
  return false;
}

/**
 * Build a safe PGN after a chess-content edit:
 * - Keep comments on plies 1..sharedPrefix (and start-position commentBefore on first move).
 * - Clear comments on divergent plies of the NEW line (never reattach old comments to wrong moves).
 */
export function reconcileAnnotationsAfterChessEdit(
  previousPgn: string,
  nextPgn: string,
): AnnotationIntegrityReport {
  const prevId = openingChessIdentityFromPgn(previousPgn);
  const nextId = openingChessIdentityFromPgn(nextPgn);
  let shared = 0;
  if (prevId && nextId && prevId.startFen === nextId.startFen) {
    const lim = Math.min(prevId.mainlineSans.length, nextId.mainlineSans.length);
    while (shared < lim && prevId.mainlineSans[shared] === nextId.mainlineSans[shared]) {
      shared += 1;
    }
  }

  const prevParsed = parseReaderPgn(previousPgn, { allowEmptyMoves: true, rawPgn: previousPgn });
  const nextParsed = parseReaderPgn(nextPgn, { allowEmptyMoves: true, rawPgn: nextPgn });
  if (!nextParsed.ok) {
    return {
      sharedPrefixPlies: shared,
      droppedAnnotationCount: 0,
      lostAnnotations: false,
      pgnText: nextPgn,
    };
  }

  let dropped = 0;
  if (prevParsed.ok) {
    const prevIds = mainNodeIds(prevParsed.game);
    for (let i = shared; i < prevIds.length; i += 1) {
      if (nodeHasAnnotation(prevParsed.game.nodesById[prevIds[i]!])) dropped += 1;
    }
  }

  // Clear annotations on next game after shared prefix (safety: never keep mismatched ones).
  const game = nextParsed.game;
  const nextIds = mainNodeIds(game);
  const nodesById: Record<string, ReaderNode> = { ...game.nodesById };
  for (let i = shared; i < nextIds.length; i += 1) {
    const id = nextIds[i]!;
    const node = nodesById[id];
    if (!node) continue;
    if (node.comment || node.commentBefore) {
      dropped += 1;
      nodesById[id] = { ...node, comment: undefined, commentBefore: undefined };
    }
  }

  let headers: Record<string, string> = { ...(game.headers as Record<string, string>) };
  try {
    headers = { ...headers, ...(parsePgn(nextPgn)[0]?.headers ?? {}) };
  } catch {
    // keep
  }

  const pgnText = serializeOpeningPgn(headers, { ...game, nodesById });
  return {
    sharedPrefixPlies: shared,
    droppedAnnotationCount: dropped,
    lostAnnotations: dropped > 0,
    pgnText,
  };
}

/**
 * True when the chess content fingerprint changed (mastery path ids will change).
 * Presentation-only edits (name, tags, favorites, comments, arrows) return false
 * when the underlying SAN sequence + start FEN stay identical.
 */
export function isChessContentChange(previousPgn: string, nextPgn: string): boolean {
  const a = openingChessIdentityFromPgn(previousPgn);
  const b = openingChessIdentityFromPgn(nextPgn);
  if (!a || !b) return previousPgn.trim() !== nextPgn.trim();
  return a.startFen !== b.startFen || a.mainlineSans.join(' ') !== b.mainlineSans.join(' ');
}
