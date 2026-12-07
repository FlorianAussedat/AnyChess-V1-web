/**
 * Build a ContinueLinePath from a SAN list (synthetic sticky path after
 * cross-file / transposition bifurcation). Does not invent comments.
 */
import { Chess } from 'chess.js';
import { DEFAULT_FEN } from './repertoireTree.ts';
import type { ContinueLinePath } from '../continueLine/types.ts';
import type { RepertoireMoveChoice } from './types.ts';

export function continuePathFromSans(input: {
  pathId: string;
  sans: readonly string[];
  startFen?: string | null;
  sourceLabel?: string | null;
}): ContinueLinePath {
  const start = input.startFen?.trim() || DEFAULT_FEN;
  const chess = new Chess(start);
  const fensBefore: string[] = [];
  const choices: RepertoireMoveChoice[] = [];
  const sans: string[] = [];

  for (const san of input.sans) {
    const before = chess.fen();
    let move;
    try {
      move = chess.move(san);
    } catch {
      break;
    }
    if (!move) break;
    fensBefore.push(before);
    sans.push(move.san);
    choices.push({
      san: move.san,
      uci: `${move.from}${move.to}${move.promotion ?? ''}`,
      from: move.from,
      to: move.to,
      promotion: move.promotion,
      comment: undefined,
      nags: [],
      weight: 1,
      tags: [],
      fenAfter: move.after,
    });
  }

  return {
    id: input.pathId,
    sans,
    fensBefore,
    choices,
    sourceLabel: input.sourceLabel ?? undefined,
  };
}
