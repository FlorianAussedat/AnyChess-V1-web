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
      /** Some monthly archives failed but enough games were recovered. */
      partial?: boolean;
      detail?: string;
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
const FETCH_DEADLINE_MS = 45_000;
const ACCEPT_PGN = 'application/x-chess-pgn';
const ACCEPT_RETRY = 'application/x-chess-pgn, text/plain, */*';

export function sanitizePublicUsername(raw: string): string | null {
  const u = raw.trim();
  if (!u || u.length < 2 || u.length > 40) return null;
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

/** Reject HTML/JSON/challenge bodies that are not chess PGN. */
export function looksLikePgn(text: string): boolean {
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return false;
  if (/^\s*</.test(trimmed) || /<!DOCTYPE/i.test(trimmed)) return false;
  // JSON object — PGN tags always use [Tag "…"], never a leading `{`.
  if (/^\s*\{/.test(trimmed)) return false;
  // JSON array (e.g. `[{…}]` / `["…"]`) — not a PGN tag line.
  if (/^\s*\[\s*[{"]/.test(trimmed)) return false;
  return /\[[A-Za-z]+\s+"/.test(trimmed);
}

export function parseFetchedGames(
  platform: 'lichess' | 'chesscom',
  pgnText: string,
): FetchedPublicGame[] {
  if (!looksLikePgn(pgnText)) return [];
  return splitPgnGames(pgnText)
    .filter((chunk) => looksLikePgn(chunk))
    .map((chunk) => ({
      pgnText: chunk,
      platform,
      platformGameId:
        headerValue(chunk, 'Site')?.match(
          /\/(?:game|games)?\/?([A-Za-z0-9_-]+)/,
        )?.[1] ?? headerValue(chunk, 'GameId'),
      playedAtIso: headerValue(chunk, 'UTCDate')
        ? `${headerValue(chunk, 'UTCDate')!.replace(/\./g, '-')}T${headerValue(chunk, 'UTCTime') ?? '00:00:00'}Z`
        : headerValue(chunk, 'Date')?.replace(/\./g, '-'),
      white: headerValue(chunk, 'White'),
      black: headerValue(chunk, 'Black'),
      result: headerValue(chunk, 'Result'),
      timeControl:
        headerValue(chunk, 'TimeControl') ?? headerValue(chunk, 'Time'),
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

function mergeSignals(
  outer: AbortSignal | undefined,
  deadlineMs: number,
): { signal: AbortSignal; clear: () => void } {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), deadlineMs);
  const onAbort = () => ctrl.abort();
  if (outer) {
    if (outer.aborted) ctrl.abort();
    else outer.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: ctrl.signal,
    clear: () => {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onAbort);
    },
  };
}

function sortGamesNewestFirst(games: FetchedPublicGame[]): FetchedPublicGame[] {
  return [...games].sort((a, b) => {
    const ta = a.playedAtIso ? Date.parse(a.playedAtIso) : NaN;
    const tb = b.playedAtIso ? Date.parse(b.playedAtIso) : NaN;
    if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return tb - ta;
    if (Number.isFinite(ta) && !Number.isFinite(tb)) return -1;
    if (!Number.isFinite(ta) && Number.isFinite(tb)) return 1;
    return 0;
  });
}

/**
 * Fetch recent public games as PGN from Lichess (no auth).
 *
 * Empty HTTP 200 bodies retry once with a broader Accept before concluding
 * `no-games` — RN Android stacks sometimes mishandle the chess-pgn media type.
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
  const deadline = mergeSignals(options?.signal, FETCH_DEADLINE_MS);

  const attempt = async (accept: string): Promise<Response> =>
    fetchFn(url, {
      method: 'GET',
      headers: {
        Accept: accept,
        'User-Agent': USER_AGENT,
      },
      signal: deadline.signal,
    });

  const finishOk = (games: FetchedPublicGame[]): PublicGamesFetchResult => ({
    ok: true,
    platform: 'lichess',
    pgnText: games.map((g) => g.pgnText).join('\n\n'),
    gameCount: games.length,
    games,
  });

  try {
    let res = await attempt(ACCEPT_PGN);
    if (res.status === 404) return mapHttpFailure('lichess', 404);
    if (res.status === 429) return mapHttpFailure('lichess', 429);
    if (res.status >= 500) return mapHttpFailure('lichess', res.status);

    if (res.ok) {
      const body = await res.text();
      if (body.trim()) {
        if (!looksLikePgn(body)) {
          // Unexpected HTML/JSON — retry once before treating as parse error.
          res = await attempt(ACCEPT_RETRY);
          if (!res.ok) return mapHttpFailure('lichess', res.status);
          const retryBody = await res.text();
          if (!retryBody.trim()) {
            return { ok: false, platform: 'lichess', reason: 'parse', detail: 'non-pgn' };
          }
          if (!looksLikePgn(retryBody)) {
            return { ok: false, platform: 'lichess', reason: 'parse', detail: 'non-pgn' };
          }
          const games = parseFetchedGames('lichess', retryBody);
          if (games.length === 0) {
            return { ok: false, platform: 'lichess', reason: 'parse' };
          }
          return finishOk(games);
        }
        const games = parseFetchedGames('lichess', body);
        if (games.length === 0) {
          return { ok: false, platform: 'lichess', reason: 'parse', detail: 'empty-pgn-parse' };
        }
        return finishOk(games);
      }

      // Empty 200: retry with looser Accept before concluding no-games.
      res = await attempt(ACCEPT_RETRY);
      if (res.status === 404) return mapHttpFailure('lichess', 404);
      if (res.status === 429) return mapHttpFailure('lichess', 429);
      if (!res.ok) return mapHttpFailure('lichess', res.status);
      const retryBody = await res.text();
      if (!retryBody.trim()) {
        return { ok: false, platform: 'lichess', reason: 'no-games' };
      }
      if (!looksLikePgn(retryBody)) {
        return { ok: false, platform: 'lichess', reason: 'parse', detail: 'non-pgn-retry' };
      }
      const games = parseFetchedGames('lichess', retryBody);
      if (games.length === 0) {
        return { ok: false, platform: 'lichess', reason: 'parse' };
      }
      return finishOk(games);
    }

    // Non-OK first response (other than 404/429/5xx): one Accept retry.
    res = await attempt(ACCEPT_RETRY);
    if (!res.ok) return mapHttpFailure('lichess', res.status);
    const pgnText = await res.text();
    if (!pgnText.trim()) {
      return { ok: false, platform: 'lichess', reason: 'no-games' };
    }
    if (!looksLikePgn(pgnText)) {
      return { ok: false, platform: 'lichess', reason: 'parse', detail: 'non-pgn' };
    }
    const games = parseFetchedGames('lichess', pgnText);
    if (games.length === 0) {
      return { ok: false, platform: 'lichess', reason: 'parse' };
    }
    return finishOk(games);
  } catch (err) {
    if (aborted(err) || options?.signal?.aborted || deadline.signal.aborted) {
      return { ok: false, platform: 'lichess', reason: 'cancelled' };
    }
    return {
      ok: false,
      platform: 'lichess',
      reason: 'network',
      detail: err instanceof Error ? err.message : String(err),
    };
  } finally {
    deadline.clear();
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
  const deadline = mergeSignals(options?.signal, FETCH_DEADLINE_MS);

  try {
    const profile = await fetchFn(
      `https://api.chess.com/pub/player/${encodeURIComponent(lower)}`,
      {
        headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
        signal: deadline.signal,
      },
    );
    if (!profile.ok) return mapHttpFailure('chesscom', profile.status);

    const archivesRes = await fetchFn(
      `https://api.chess.com/pub/player/${encodeURIComponent(lower)}/games/archives`,
      {
        headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
        signal: deadline.signal,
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
    let monthServerFailures = 0;
    let monthNetworkSkips = 0;
    const monthCap = Math.min(archives.length, 24);
    for (let i = archives.length - 1; i >= 0 && collected.length < max; i -= 1) {
      if (archives.length - 1 - i >= monthCap) break;
      if (deadline.signal.aborted) {
        return { ok: false, platform: 'chesscom', reason: 'cancelled' };
      }
      const monthUrl = archives[i]!;
      let monthRes: Response;
      try {
        monthRes = await fetchFn(monthUrl, {
          headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
          signal: deadline.signal,
        });
      } catch (err) {
        if (aborted(err) || deadline.signal.aborted) {
          return { ok: false, platform: 'chesscom', reason: 'cancelled' };
        }
        monthNetworkSkips += 1;
        continue;
      }
      if (monthRes.status === 429) return mapHttpFailure('chesscom', 429);
      if (monthRes.status >= 500) {
        monthServerFailures += 1;
        continue;
      }
      if (!monthRes.ok) {
        monthNetworkSkips += 1;
        continue;
      }
      const month = (await monthRes.json()) as ChessComMonth;
      const monthGames = Array.isArray(month.games) ? month.games : [];
      for (let g = monthGames.length - 1; g >= 0 && collected.length < max; g -= 1) {
        const game = monthGames[g]!;
        const pgn = typeof game.pgn === 'string' ? game.pgn.trim() : '';
        if (!pgn || !looksLikePgn(pgn)) continue;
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
      if (monthServerFailures > 0 && monthServerFailures >= monthNetworkSkips) {
        return {
          ok: false,
          platform: 'chesscom',
          reason: 'server',
          detail: `month-failures:${monthServerFailures}`,
        };
      }
      if (monthServerFailures + monthNetworkSkips > 0 && archives.length > 0) {
        return {
          ok: false,
          platform: 'chesscom',
          reason: 'network',
          detail: 'archives-unavailable',
        };
      }
      return { ok: false, platform: 'chesscom', reason: 'no-games' };
    }

    const ordered = sortGamesNewestFirst(collected).slice(0, max);
    const partial = monthServerFailures > 0 || monthNetworkSkips > 0;
    return {
      ok: true,
      platform: 'chesscom',
      pgnText: ordered.map((g) => g.pgnText).join('\n\n'),
      gameCount: ordered.length,
      games: ordered,
      partial: partial || undefined,
      detail: partial
        ? `partial;serverMonths=${monthServerFailures};skipped=${monthNetworkSkips}`
        : undefined,
    };
  } catch (err) {
    if (aborted(err) || options?.signal?.aborted || deadline.signal.aborted) {
      return { ok: false, platform: 'chesscom', reason: 'cancelled' };
    }
    return {
      ok: false,
      platform: 'chesscom',
      reason: 'network',
      detail: err instanceof Error ? err.message : String(err),
    };
  } finally {
    deadline.clear();
  }
}
