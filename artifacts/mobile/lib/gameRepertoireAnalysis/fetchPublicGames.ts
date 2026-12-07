/**
 * Optional one-shot public game fetch (Lichess).
 * Manual complementary import — never background sync, never OAuth.
 *
 * Lichess API: https://lichess.org/api#tag/Games/operation/apiGamesUser
 * Respect rate limits; caller must not poll.
 */
export type PublicGamesFetchResult =
  | { ok: true; platform: 'lichess'; pgnText: string; gameCount: number }
  | {
      ok: false;
      platform: 'lichess' | 'chesscom';
      reason: 'network' | 'not-found' | 'rate-limit' | 'unsupported' | 'invalid-username';
      detail?: string;
    };

const LICHESS_MAX_GAMES = 20;

function sanitizeUsername(raw: string): string | null {
  const u = raw.trim();
  if (!u || u.length > 40) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(u)) return null;
  return u;
}

/**
 * Fetch recent public games as PGN from Lichess (no auth).
 * Caps at {@link LICHESS_MAX_GAMES} to stay interactive.
 */
export async function fetchLichessPublicGamesPgn(
  username: string,
  options?: { max?: number; signal?: AbortSignal; fetchImpl?: typeof fetch },
): Promise<PublicGamesFetchResult> {
  const user = sanitizeUsername(username);
  if (!user) {
    return { ok: false, platform: 'lichess', reason: 'invalid-username' };
  }
  const max = Math.min(LICHESS_MAX_GAMES, Math.max(1, options?.max ?? LICHESS_MAX_GAMES));
  const url =
    `https://lichess.org/api/games/user/${encodeURIComponent(user)}` +
    `?max=${max}&pgnInJson=false&clocks=false&evals=false&opening=true`;
  const fetchFn = options?.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(url, {
      method: 'GET',
      headers: { Accept: 'application/x-chess-pgn' },
      signal: options?.signal,
    });
    if (res.status === 404) {
      return { ok: false, platform: 'lichess', reason: 'not-found' };
    }
    if (res.status === 429) {
      return { ok: false, platform: 'lichess', reason: 'rate-limit' };
    }
    if (!res.ok) {
      return {
        ok: false,
        platform: 'lichess',
        reason: 'network',
        detail: `HTTP ${res.status}`,
      };
    }
    const pgnText = await res.text();
    if (!pgnText.trim()) {
      return { ok: false, platform: 'lichess', reason: 'not-found' };
    }
    const gameCount = (pgnText.match(/\[Event /g) ?? []).length || 1;
    return { ok: true, platform: 'lichess', pgnText, gameCount };
  } catch (err) {
    return {
      ok: false,
      platform: 'lichess',
      reason: 'network',
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Chess.com public archive fetch is deferred — monthly pagination + JSON. */
export async function fetchChessComPublicGamesPgn(
  _username: string,
): Promise<PublicGamesFetchResult> {
  return { ok: false, platform: 'chesscom', reason: 'unsupported' };
}
