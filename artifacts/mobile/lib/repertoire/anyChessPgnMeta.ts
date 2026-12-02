/**
 * Documented AnyChess PGN metadata tags for openings export/import.
 *
 * External readers ignore unknown tags; chess moves remain readable.
 * Personal stats / account ids are never written here.
 */

export const ANYCHESS_PGN_META = {
  side: 'AnyChessSide',
  folderPath: 'AnyChessFolder',
  tags: 'AnyChessTags',
  favorite: 'AnyChessFavorite',
  lineEnd: 'anychess line-end',
} as const;

export type AnyChessPgnSide = 'white' | 'black';

export function encodeAnyChessSide(side: AnyChessPgnSide | null | undefined): string | undefined {
  if (side === 'white' || side === 'black') return side;
  return undefined;
}

export function decodeAnyChessSide(
  headers: Record<string, string> | null | undefined,
): AnyChessPgnSide | null {
  const raw = headers?.[ANYCHESS_PGN_META.side]?.trim().toLowerCase();
  if (raw === 'white' || raw === 'black') return raw;
  return null;
}

export function encodeAnyChessFolderPath(path: string | null | undefined): string | undefined {
  const trimmed = path?.trim();
  return trimmed ? trimmed.slice(0, 240) : undefined;
}

export function encodeAnyChessTags(tags: readonly string[] | null | undefined): string | undefined {
  if (!tags?.length) return undefined;
  const cleaned = tags
    .map((t) => t.trim().replace(/[,"]/g, ' '))
    .filter(Boolean)
    .slice(0, 32);
  return cleaned.length ? cleaned.join(', ') : undefined;
}

export function encodeAnyChessFavorite(favorite: boolean | null | undefined): string | undefined {
  if (favorite === true) return '1';
  return undefined;
}

export function decodeAnyChessFolderPath(
  headers: Record<string, string> | null | undefined,
): string | null {
  const raw = headers?.[ANYCHESS_PGN_META.folderPath]?.trim();
  return raw ? raw.slice(0, 240) : null;
}

export function decodeAnyChessTags(
  headers: Record<string, string> | null | undefined,
): string[] {
  const raw = headers?.[ANYCHESS_PGN_META.tags]?.trim();
  if (!raw) return [];
  return raw
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 32);
}

export function decodeAnyChessFavorite(
  headers: Record<string, string> | null | undefined,
): boolean {
  const raw = headers?.[ANYCHESS_PGN_META.favorite]?.trim();
  return raw === '1' || raw?.toLowerCase() === 'true';
}

/**
 * Optional metadata restore for reimport (PR09).
 * Never restores account/line/stats ids — only presentation hints.
 * Callers must ask the user before applying folder/tags/favorite.
 */
export type AnyChessPgnImportHints = {
  side: AnyChessPgnSide | null;
  folderPath: string | null;
  tags: string[];
  favorite: boolean;
};

export function readAnyChessPgnImportHints(
  headers: Record<string, string> | null | undefined,
): AnyChessPgnImportHints {
  return {
    side: decodeAnyChessSide(headers),
    folderPath: decodeAnyChessFolderPath(headers),
    tags: decodeAnyChessTags(headers),
    favorite: decodeAnyChessFavorite(headers),
  };
}

/** Comment body fragment marking a prefix line that ends while siblings continue. */
export function anyChessLineEndDirective(displayName?: string): string {
  const name = displayName?.trim().replace(/[\[\]]/g, '').slice(0, 120);
  return name
    ? `[%${ANYCHESS_PGN_META.lineEnd} "${name}"]`
    : `[%${ANYCHESS_PGN_META.lineEnd}]`;
}

const LINE_END_RE = /\[%\s*anychess\s+line-end(?:\s+"([^"]*)")?\s*\]/i;

export function parseAnyChessLineEnd(
  comment: string | null | undefined,
): { present: boolean; name?: string } {
  if (!comment) return { present: false };
  const m = comment.match(LINE_END_RE);
  if (!m) return { present: false };
  const name = m[1]?.trim();
  return name ? { present: true, name } : { present: true };
}

export function stripAnyChessLineEndDirective(comment: string): string {
  return comment.replace(LINE_END_RE, '').replace(/\s{2,}/g, ' ').trim();
}
