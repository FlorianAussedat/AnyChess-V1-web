/**
 * Protect personal comments / %cal / %csl against silent stripping by older editors.
 * When chess fingerprint matches but board directives disappeared, restore from backup.
 */
import {
  parseOpeningBoardAnnotations,
  mergeCommentWithBoardAnnotations,
  stripBoardAnnotationDirectives,
} from './openingBoardAnnotations.ts';
import { openingChessIdentityFromPgn } from './openingChessIdentity.ts';
import { parseReaderPgn } from '../gameReader/parseReaderPgn.ts';
import { serializeOpeningPgn } from '../openingStudy/serializeOpeningPgn.ts';
import { parsePgn } from './pgnParser.ts';
import type { ReaderNode } from '../gameReader/types.ts';

function hasBoardDirectives(text: string): boolean {
  return /\[%\s*(cal|csl)\b/i.test(text);
}

function mainIds(nodesById: Record<string, ReaderNode>, rootIds: string[]): string[] {
  const ids: string[] = [];
  let childIds = rootIds;
  while (childIds[0]) {
    const id = childIds[0];
    ids.push(id);
    const node = nodesById[id];
    if (!node) break;
    childIds = node.childIds;
  }
  return ids;
}

/**
 * If `livePgn` lost %cal/%csl (or human comments on shared prefix) vs `backupPgn`
 * while chess content is identical, merge backup annotations onto the live tree.
 */
export function recoverAnnotationsFromBackup(
  livePgn: string,
  backupPgn: string,
): { pgnText: string; recovered: boolean } {
  const liveId = openingChessIdentityFromPgn(livePgn);
  const backupId = openingChessIdentityFromPgn(backupPgn);
  if (!liveId || !backupId || liveId.fingerprint !== backupId.fingerprint) {
    return { pgnText: livePgn, recovered: false };
  }
  if (!hasBoardDirectives(backupPgn) && !/\{[^}]+\}/.test(backupPgn)) {
    return { pgnText: livePgn, recovered: false };
  }
  // If live already has the same directive count, skip.
  const liveCal = (livePgn.match(/\[%\s*cal\b/gi) ?? []).length;
  const backupCal = (backupPgn.match(/\[%\s*cal\b/gi) ?? []).length;
  const liveCsl = (livePgn.match(/\[%\s*csl\b/gi) ?? []).length;
  const backupCsl = (backupPgn.match(/\[%\s*csl\b/gi) ?? []).length;
  if (liveCal >= backupCal && liveCsl >= backupCsl && livePgn.includes('{') === backupPgn.includes('{')) {
    // Still may have lost human comments — continue only if backup has more comment braces.
    const liveBraces = (livePgn.match(/\{/g) ?? []).length;
    const backupBraces = (backupPgn.match(/\{/g) ?? []).length;
    if (liveBraces >= backupBraces) return { pgnText: livePgn, recovered: false };
  }

  const liveParsed = parseReaderPgn(livePgn, { allowEmptyMoves: true, rawPgn: livePgn });
  const backupParsed = parseReaderPgn(backupPgn, { allowEmptyMoves: true, rawPgn: backupPgn });
  if (!liveParsed.ok || !backupParsed.ok) return { pgnText: livePgn, recovered: false };

  const liveIds = mainIds(liveParsed.game.nodesById, liveParsed.game.rootIds);
  const backupIds = mainIds(backupParsed.game.nodesById, backupParsed.game.rootIds);
  const lim = Math.min(liveIds.length, backupIds.length);
  const nodesById = { ...liveParsed.game.nodesById };
  let recovered = false;
  for (let i = 0; i < lim; i += 1) {
    const liveNode = nodesById[liveIds[i]!];
    const backupNode = backupParsed.game.nodesById[backupIds[i]!];
    if (!liveNode || !backupNode) continue;
    const liveSan = liveNode.san;
    const backupSan = backupNode.san;
    if (liveSan !== backupSan) break;

    let comment = liveNode.comment ?? '';
    const backupHuman = stripBoardAnnotationDirectives(backupNode.comment ?? '');
    const liveHuman = stripBoardAnnotationDirectives(comment);
    const backupBoard = parseOpeningBoardAnnotations(backupNode.comment);
    const liveBoard = parseOpeningBoardAnnotations(comment);
    const needBoard =
      backupBoard.arrows.length > liveBoard.arrows.length ||
      backupBoard.squares.length > liveBoard.squares.length;
    const needHuman = backupHuman && !liveHuman;
    if (!needBoard && !needHuman) continue;

    const human = liveHuman || backupHuman;
    const board = needBoard
      ? {
          arrows: [...liveBoard.arrows, ...backupBoard.arrows.filter(
            (a) => !liveBoard.arrows.some((b) => b.from === a.from && b.to === a.to),
          )],
          squares: [...liveBoard.squares, ...backupBoard.squares.filter(
            (s) => !liveBoard.squares.some((b) => b.square === s.square),
          )],
        }
      : liveBoard;
    comment = mergeCommentWithBoardAnnotations(human, board);
    const commentBefore = liveNode.commentBefore || backupNode.commentBefore;
    nodesById[liveIds[i]!] = { ...liveNode, comment: comment || undefined, commentBefore };
    recovered = true;
  }

  if (!recovered) return { pgnText: livePgn, recovered: false };

  let headers: Record<string, string> = {
    ...(liveParsed.game.headers as Record<string, string>),
  };
  try {
    headers = { ...headers, ...(parsePgn(livePgn)[0]?.headers ?? {}) };
  } catch {
    // keep
  }
  return {
    pgnText: serializeOpeningPgn(headers, { ...liveParsed.game, nodesById }),
    recovered: true,
  };
}

export function pgnHasPersonalAnnotations(pgnText: string): boolean {
  return hasBoardDirectives(pgnText) || /\{[^}%][^}]*\}/.test(pgnText);
}
