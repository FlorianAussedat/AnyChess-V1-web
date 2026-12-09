/**
 * One-shot public game fetch (Lichess + Chess.com).
 * No OAuth, no background sync, no polling — official public HTTP APIs only.
 */
export type PublicGamesFetchReason =
  | 'network'
  | 'not-found'
  | 'no-games'
  | 'rate-limit'
  | 'unsupported'
  | 'invalid-username'
  | 'parse'
  | 'server'
  | 'cancelled';

export type FetchedPublicGame = {
  pgnText: string;
  platform: 'lichess' | 'chesscom';
  platformGameId?: string;
  playedAtIso?: string;
  white?: string;
  black?: string;
  result?: string;
  timeControl?: string;
  opening?: string;
  whiteElo?: string;
  blackElo?: string;
};

export type PublicGamesFetchResult =
  | {
      ok: true;
      platform: 'lichess' | 'chesscom';
      pgnText: string;
      gameCount: number;
      games: FetchedPublicGame[];
    }
  | {
      ok: false;
      platform: 'lichess' | 'chesscom';
      reason: PublicGamesFetchReason;
      detail?: string;
    };

const DEFAULT_MAX = 20;
const ALLOWED_MAX = new Set([10, 20, 50]);
const USER_AGENT = 'AnyChess/0.0.8 (preview; public-game-import)';

export function sanitizePublicUsername(raw: string): string | null {
  const u = raw.trim();
  if (!u || u.length < 2 || u.length > 40) return null;
  // Lichess/Chess.com: letters, digits, underscore, hyphen. Keep original casing
  // for Chess.com URLs; Lichess is case-insensitive.
  if (!/^[A-Za-z0-9_-]+$/.test(u)) return null;
  return u;
}

export function clampPublicGameMax(max?: number): number {
  if (max != null && ALLOWED_MAX.has(max)) return max;
  return DEFAULT_MAX;
}

function headerValue(pgn: string, name: string): string | undefined {
  const re = new RegExp(`\\[${name}\\s+"([^"]*)"\\]`, 'i');
  return re.exec(pgn)?.[1];
}

export function splitPgnGames(pgnText: string): string[] {
  const text = pgnText.replace(/^\uFEFF/, '').trim();
  if (!text) return [];
  const parts = text.split(/\n\s*\n(?=\[)/);
  return parts.map((p) => p.trim()).filter(Boolean);
}

export function parseFetchedGames(
  platform: 'lichess' | 'chesscom',
  pgnText: string,
): FetchedPublicGame[] {
  return splitPgnGames(pgnText).map((chunk) => ({
    pgnText: chunk,
    platform,
    platformGameId:
      headerValue(chunk, 'Site')?.match(/\/(?:game|games)?\/?([A-Za-z0-9_-]+)/)?.[1] ??
      headerValue(chunk, 'GameId'),
    playedAtIso: headerValue(chunk, 'UTCDate')
      ? `${headerValue(chunk, 'UTCDate')!.replace(/\./g, '-')}T${headerValue(chunk, 'UTCTime') ?? '00:00:00'}Z`
      : headerValue(chunk, 'Date')?.replace(/\./g, '-'),
    white: headerValue(chunk, 'White'),
    black: headerValue(chunk, 'Black'),
    result: headerValue(chunk, 'Result'),
    timeControl: headerValue(chunk, 'TimeControl') ?? headerValue(chunk, 'Time'),
    opening: headerValue(chunk, 'Opening') ?? headerValue(chunk, 'ECO'),
    whiteElo: headerValue(chunk, 'WhiteElo'),
    blackElo: headerValue(chunk, 'BlackElo'),
  }));
}

function mapHttpFailure(
  platform: 'lichess' | 'chesscom',
  status: number,
): PublicGamesFetchResult {
  if (status === 404) return { ok: false, platform, reason: 'not-found' };
  if (status === 429) return { ok: false, platform, reason: 'rate-limit' };
  if (status >= 500) {
    return { ok: false, platform, reason: 'server', detail: `HTTP ${status}` };
  }
  return { ok: false, platform, reason: 'network', detail: `HTTP ${status}` };
}

function aborted(err: unknown): boolean {
  return (
    (err instanceof Error && err.name === 'AbortError') ||
    (typeof DOMException !== 'undefined' &&
      err instanceof DOMException &&
      err.name === 'AbortError')
  );
}

/**
 * Fetch recent public games as PGN from Lichess (no auth).
 *
 * Root-cause notes (Pixel / RN):
 * - Empty 200 bodies were previously mapped to `not-found` (false "user missing").
 * - Strict Accept-only paths can yield empty bodies on some RN stacks; we retry
 *   with a broader Accept and keep error reasons distinct.
 */
export async function fetchLichessPublicGamesPgn(
  username: string,
  options?: { max?: number; signal?: AbortSignal; fetchImpl?: typeof fetch },
): Promise<PublicGamesFetchResult> {
  const user = sanitizePublicUsername(username);
  if (!user) {
    return { ok: false, platform: 'lichess', reason: 'invalid-username' };
  }
  const max = clampPublicGameMax(options?.max);
  const fetchFn = options?.fetchImpl ?? fetch;
  const url =
    `https://lichess.org/api/games/user/${encodeURIComponent(user)}` +
    `?max=${max}&pgnInJson=false&clocks=false&evals=false&opening=true&moves=true`;

  const attempt = async (accept: string): Promise<Response> =>
    fetchFn(url, {
      method: 'GET',
      headers: {
        Accept: accept,
        'User-Agent': USER_AGENT,
      },
      signal: options?.signal,
    });

  try {
    let res = await attempt('application/x-chess-pgn');
    if (res.ok) {
      const pgnText = await res.text();
      if (!pgnText.trim()) {
        // User exists (not 404) but no exportable public games.
        return { ok: false, platform: 'lichess', reason: 'no-games' };
      }
      const games = parseFetchedGames('lichess', pgnText);
      if (games.length === 0) {
        return { ok: false, platform: 'lichess', reason: 'parse', detail: 'empty-pgn-parse' };
      }
      return {
        ok: true,
        platform: 'lichess',
        pgnText: games.map((g) => g.pgnText).join('\n\n'),
        gameCount: games.length,
        games,
      };
    }
    if (res.status === 404) return mapHttpFailure('lichess', 404);
    if (res.status === 429) return mapHttpFailure('lichess', 429);
    if (res.status >= 500) return mapHttpFailure('lichess', res.status);

    // Retry once with a looser Accept (some Android stacks mishandle chess-pgn).
    res = await attempt('application/x-chess-pgn, text/plain, */*');
    if (!res.ok) return mapHttpFailure('lichess', res.status);
    const pgnText = await res.text();
    if (!pgnText.trim()) {
      return { ok: false, platform: 'lichess', reason: 'no-games' };
    }
    const games = parseFetchedGames('lichess', pgnText);
    if (games.length === 0) {
      return { ok: false, platform: 'lichess', reason: 'parse' };
    }
    return {
      ok: true,
      platform: 'lichess',
      pgnText: games.map((g) => g.pgnText).join('\n\n'),
      gameCount: games.length,
      games,
    };
  } catch (err) {
    if (aborted(err) || options?.signal?.aborted) {
      return { ok: false, platform: 'lichess', reason: 'cancelled' };
    }
    return {
      ok: false,
      platform: 'lichess',
      reason: 'network',
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

type ChessComArchives = { archives: string[] };
type ChessComMonth = {
  games?: Array<{
    pgn?: string;
    url?: string;
    end_time?: number;
    time_control?: string;
    white?: { username?: string; rating?: number; result?: string };
    black?: { username?: string; rating?: number; result?: string };
    eco?: string;
  }>;
};

/**
 * Chess.com public monthly archives → newest N games as PGN.
 * https://www.chess.com/news/view/published-data-api
 */
export async function fetchChessComPublicGamesPgn(
  username: string,
  options?: { max?: number; signal?: AbortSignal; fetchImpl?: typeof fetch },
): Promise<PublicGamesFetchResult> {
  const user = sanitizePublicUsername(username);
  if (!user) {
    return { ok: false, platform: 'chesscom', reason: 'invalid-username' };
  }
  const max = clampPublicGameMax(options?.max);
  const fetchFn = options?.fetchImpl ?? fetch;
  const lower = user.toLowerCase();

  try {
    const profile = await fetchFn(
      `https://api.chess.com/pub/player/${encodeURIComponent(lower)}`,
      {
        headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
        signal: options?.signal,
      },
    );
    if (!profile.ok) return mapHttpFailure('chesscom', profile.status);

    const archivesRes = await fetchFn(
      `https://api.chess.com/pub/player/${encodeURIComponent(lower)}/games/archives`,
      {
        headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
        signal: options?.signal,
      },
    );
    if (!archivesRes.ok) return mapHttpFailure('chesscom', archivesRes.status);
    const archivesJson = (await archivesRes.json()) as ChessComArchives;
    const archives = Array.isArray(archivesJson.archives)
      ? [...archivesJson.archives]
      : [];
    if (archives.length === 0) {
      return { ok: false, platform: 'chesscom', reason: 'no-games' };
    }

    const collected: FetchedPublicGame[] = [];
    // Newest month last in the official list — walk reverse with a hard bound.
    const monthCap = Math.min(archives.length, 24);
    for (let i = archives.length - 1; i >= 0 && collected.length < max; i -= 1) {
      if (archives.length - 1 - i >= monthCap) break;
      const monthUrl = archives[i]!;
      const monthRes = await fetchFn(monthUrl, {
        headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
        signal: options?.signal,
      });
      if (monthRes.status === 429) return mapHttpFailure('chesscom', 429);
      if (!monthRes.ok) continue;
      const month = (await monthRes.json()) as ChessComMonth;
      const monthGames = Array.isArray(month.games) ? month.games : [];
      for (let g = monthGames.length - 1; g >= 0 && collected.length < max; g -= 1) {
        const game = monthGames[g]!;
        const pgn = typeof game.pgn === 'string' ? game.pgn.trim() : '';
        if (!pgn) continue;
        collected.push({
          pgnText: pgn,
          platform: 'chesscom',
          platformGameId: game.url,
          playedAtIso:
            typeof game.end_time === 'number'
              ? new Date(game.end_time * 1000).toISOString()
              : undefined,
          white: game.white?.username,
          black: game.black?.username,
          // Prefer authentic PGN Result; never invent win/lose labels.
          result: headerValue(pgn, 'Result'),
          timeControl: game.time_control ?? headerValue(pgn, 'TimeControl'),
          opening:
            headerValue(pgn, 'Opening') ??
            headerValue(pgn, 'ECO') ??
            (typeof game.eco === 'string' && !/^https?:/i.test(game.eco)
              ? game.eco
              : undefined),
          whiteElo:
            game.white?.rating != null
              ? String(game.white.rating)
              : headerValue(pgn, 'WhiteElo'),
          blackElo:
            game.black?.rating != null
              ? String(game.black.rating)
              : headerValue(pgn, 'BlackElo'),
        });
      }
    }

    if (collected.length === 0) {
      return { ok: false, platform: 'chesscom', reason: 'no-games' };
    }
    return {
      ok: true,
      platform: 'chesscom',
      pgnText: collected.map((g) => g.pgnText).join('\n\n'),
      gameCount: collected.length,
      games: collected,
    };
  } catch (err) {
    if (aborted(err) || options?.signal?.aborted) {
      return { ok: false, platform: 'chesscom', reason: 'cancelled' };
    }
    return {
      ok: false,
      platform: 'chesscom',
      reason: 'network',
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}
