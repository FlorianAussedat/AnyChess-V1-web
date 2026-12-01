/**
 * Deterministic opening-line naming for multivariant import (offline).
 * Uses PGN headers + local ECO openings.json — never invents ECO/theory codes.
 */
import { identifyOpeningFromSans } from '../openings/OpeningIdentifier.ts';
import { getOpeningDisplayName } from '../openings/openingDisplayName.ts';
import { isGenericReviewLineName } from './reviewLineName.ts';
import type { ExtractedOpeningLine } from './extractOpeningLinesFromPgn.ts';

function headerValue(headers: Record<string, string>, key: string): string {
  const direct = headers[key]?.trim();
  if (direct) return direct;
  const found = Object.entries(headers).find(
    ([k, v]) => k.toLowerCase() === key.toLowerCase() && v.trim().length > 0,
  );
  return found?.[1]?.trim() ?? '';
}

export function suggestOpeningLineName(
  line: Pick<ExtractedOpeningLine, 'headers' | 'sans' | 'lineEndName' | 'gameIndex' | 'branchIndex'>,
  opts?: { locale?: 'fr' | 'en'; gameCount?: number },
): string {
  const locale = opts?.locale ?? 'fr';
  if (line.lineEndName && !isGenericReviewLineName(line.lineEndName)) {
    return line.lineEndName.trim();
  }

  const fromHeaders = getOpeningDisplayName({ headers: line.headers });
  if (fromHeaders && !isGenericReviewLineName(fromHeaders)) {
    return fromHeaders;
  }

  const eco = headerValue(line.headers, 'ECO');
  const identified =
    line.sans.length > 0 ? identifyOpeningFromSans(line.sans) : null;
  if (identified?.name && !isGenericReviewLineName(identified.name)) {
    // Only attach ECO when the local database provided it — never invent.
    if (identified.eco) return identified.name;
    return identified.name;
  }

  const event = headerValue(line.headers, 'Event');
  if (event && !isGenericReviewLineName(event) && !/^anychess/i.test(event)) {
    return event;
  }

  if (eco && identified?.name) {
    return identified.name;
  }

  const lineNo = (line.branchIndex ?? 0) + 1;
  if (locale === 'en') {
    return `Imported opening — Line ${lineNo}`;
  }
  return `Ouverture importée — Ligne ${lineNo}`;
}

/**
 * Assign unique display names across a batch (Variant 2, Line 3, …).
 */
export function assignUniqueOpeningLineNames(
  lines: readonly ExtractedOpeningLine[],
  opts?: { locale?: 'fr' | 'en' },
): string[] {
  const locale = opts?.locale ?? 'fr';
  const base = lines.map((line) => suggestOpeningLineName(line, { locale }));
  const counts = new Map<string, number>();
  for (const name of base) {
    counts.set(name.toLocaleLowerCase('fr'), (counts.get(name.toLocaleLowerCase('fr')) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  return base.map((name) => {
    const key = name.toLocaleLowerCase('fr');
    const total = counts.get(key) ?? 1;
    if (total <= 1) return name;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    if (n === 1) return name;
    if (locale === 'en') return `${name} — Variation ${n}`;
    return `${name} — Variante ${n}`;
  });
}
