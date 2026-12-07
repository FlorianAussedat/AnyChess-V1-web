/**
 * Identify which side the user played — never silently treat the opponent as the user.
 */
import type { ResolvePlayerSideInput } from './types.ts';

function normalizeName(raw: string | undefined | null): string {
  return (raw ?? '').trim().toLowerCase();
}

export type ResolvedPlayerSide = {
  side: 'white' | 'black' | null;
  source: 'explicit' | 'username' | 'prompt-needed';
  matchedName: string | null;
};

/**
 * Resolve the user's side for repertoire analysis.
 * - Explicit wins.
 * - Username match on exactly one side → that side.
 * - Both / neither → prompt-needed (null side).
 */
export function resolvePlayerSide(input: ResolvePlayerSideInput): ResolvedPlayerSide {
  if (input.explicitSide === 'white' || input.explicitSide === 'black') {
    return { side: input.explicitSide, source: 'explicit', matchedName: null };
  }

  const names = (input.usernames ?? [])
    .map(normalizeName)
    .filter((n) => n.length > 0);
  if (names.length === 0) {
    return { side: null, source: 'prompt-needed', matchedName: null };
  }

  const white = normalizeName(input.game.headers.white);
  const black = normalizeName(input.game.headers.black);
  const whiteHit = names.find((n) => n === white) ?? null;
  const blackHit = names.find((n) => n === black) ?? null;

  if (whiteHit && !blackHit) {
    return { side: 'white', source: 'username', matchedName: whiteHit };
  }
  if (blackHit && !whiteHit) {
    return { side: 'black', source: 'username', matchedName: blackHit };
  }
  // Ambiguous (both or same nick on both) or none.
  return { side: null, source: 'prompt-needed', matchedName: null };
}
