/**
 * Lot 08 — simple Chess.com / Lichess export access (no OAuth, no sync).
 *
 * Official public APIs can be used later for one-shot public username fetches
 * when network + ToS allow; this module only exposes export page URLs so the
 * player can download a PGN and import it manually (UI opens via Linking).
 */

export type PlatformExportTarget = 'chesscom' | 'lichess';

export type PlatformExportLink = {
  id: PlatformExportTarget;
  /** Deep link / HTTPS page for exporting games as PGN. */
  url: string;
  /** i18n title key */
  titleKey: string;
  /** i18n body key */
  bodyKey: string;
};

/**
 * Static export helper links — always available offline as URLs (open needs network).
 * Chess.com: user must be signed in on the site to export.
 * Lichess: export is available from the games page / API docs.
 */
export const PLATFORM_EXPORT_LINKS: readonly PlatformExportLink[] = [
  {
    id: 'chesscom',
    url: 'https://www.chess.com/games/archive',
    titleKey: 'parties.platformChessCom',
    bodyKey: 'parties.platformChessComBody',
  },
  {
    id: 'lichess',
    url: 'https://lichess.org/games/export',
    titleKey: 'parties.platformLichess',
    bodyKey: 'parties.platformLichessBody',
  },
] as const;

export function platformExportUrl(target: PlatformExportTarget): string | null {
  return PLATFORM_EXPORT_LINKS.find((l) => l.id === target)?.url ?? null;
}

/**
 * Feasibility snapshot for optional public-username fetch (documented, not wired as auto-sync).
 *
 * Lichess: `GET https://lichess.org/api/games/user/{username}` — public, rate-limited,
 * no auth required for public games, returns NDJSON/PGN. Suitable for a future one-shot
 * import if the user types a public username.
 *
 * Chess.com: `GET https://api.chess.com/pub/player/{username}/games/{YYYY}/{MM}` — public
 * JSON with PGN fields, monthly archives. No OAuth for public published games.
 *
 * Neither requires scraping. Lot 08 ships manual PGN import + open-export links only;
 * username fetch is deferred (see docs) to avoid blocking delivery on network/ToS UX.
 */
export type PlatformApiFeasibility = {
  platform: PlatformExportTarget;
  publicUsernameFetchPossible: boolean;
  requiresOAuth: boolean;
  notesKey: string;
};

export const PLATFORM_API_FEASIBILITY: readonly PlatformApiFeasibility[] = [
  {
    platform: 'lichess',
    publicUsernameFetchPossible: true,
    requiresOAuth: false,
    notesKey: 'parties.platformLichessApiNote',
  },
  {
    platform: 'chesscom',
    publicUsernameFetchPossible: true,
    requiresOAuth: false,
    notesKey: 'parties.platformChessComApiNote',
  },
];
