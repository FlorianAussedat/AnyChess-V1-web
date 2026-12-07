/**
 * Multi-game PGN helpers for community read-only consultation.
 */
import {
  buildReaderGameFromPgnTree,
  parseReaderPgn,
} from '../gameReader/parseReaderPgn.ts';
import type { ParsePgnResult, ReaderGame } from '../gameReader/types.ts';
import { parsePgn, splitGames } from '../repertoire/pgnParser.ts';

export type CommunityPgnGameSummary = {
  index: number;
  white?: string;
  black?: string;
  event?: string;
  result?: string;
};

function reconstructRawPgnSafe(
  headers: Record<string, string>,
  movetext: string,
): string {
  const headerLines = Object.entries(headers)
    .map(([k, v]) => `[${k} "${v}"]`)
    .join('\n');
  return `${headerLines}\n\n${movetext}`.trim();
}

export function listCommunityPgnGames(pgnText: string): CommunityPgnGameSummary[] {
  try {
    const blocks = splitGames(pgnText);
    return blocks.map((block, index) => ({
      index,
      white: block.headers.White,
      black: block.headers.Black,
      event: block.headers.Event,
      result: block.headers.Result,
    }));
  } catch {
    return [{ index: 0 }];
  }
}

export function parseCommunityPgnGame(
  pgnText: string,
  gameIndex = 0,
): ParsePgnResult {
  if (gameIndex <= 0) return parseReaderPgn(pgnText);
  try {
    const parsed = parsePgn(pgnText);
    const blocks = splitGames(pgnText);
    const game = parsed[gameIndex];
    if (!game) {
      return {
        ok: false,
        error: 'Impossible de lire cette partie.',
        detail: 'Index de partie invalide.',
      };
    }
    const raw = blocks[gameIndex];
    const rawPgn = raw
      ? reconstructRawPgnSafe(raw.headers, raw.movetext)
      : pgnText;
    return buildReaderGameFromPgnTree(game.headers, game.root, { rawPgn });
  } catch (e) {
    return {
      ok: false,
      error: 'Impossible de lire cette partie.',
      detail: e instanceof Error ? e.message : String(e),
    };
  }
}

export function communityReaderGameOrNull(
  pgnText: string,
  gameIndex = 0,
): ReaderGame | null {
  const parsed = parseCommunityPgnGame(pgnText, gameIndex);
  return parsed.ok ? parsed.game : null;
}
