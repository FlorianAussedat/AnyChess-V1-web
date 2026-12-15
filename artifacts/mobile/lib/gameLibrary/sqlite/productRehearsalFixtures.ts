/**
 * Synthetic libraries for the isolated product-rehearsal APK.
 * Never contains real user data.
 */
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** 20 is CI-only for fast restore round-trips; Pixel recipes still use 100+. */
export const REHEARSAL_FIXTURE_SIZES = [20, 100, 1000, 5000] as const;
export type RehearsalFixtureSize = (typeof REHEARSAL_FIXTURE_SIZES)[number];

function folder(id: string, parentId: string | null) {
  return {
    id,
    name: id,
    parentId,
    createdAt: 1,
    updatedAt: 2,
    extension: null,
  };
}

function synthGame(i: number) {
  const white = `White_${i}`;
  const black = `Black_${i}`;
  const rawPgn = [
    `[Event "Rehearsal ${i}"]`,
    `[White "${white}"]`,
    `[Black "${black}"]`,
    `[Result "*"]`,
    `[Date "2024.01.${String((i % 28) + 1).padStart(2, '0')}"]`,
    '',
    '1. e4 e5 2. Nf3 Nc6 *',
  ].join('\n');
  return {
    id: `rehearsal-g${i}`,
    displayName: `Rehearsal ${i}`,
    fingerprint: `${white}|${black}|*|Rehearsal ${i}|${START}|e4 e5 Nf3 Nc6`,
    headers: {
      white,
      black,
      result: '*',
      event: `Rehearsal ${i}`,
      date: `2024.01.${String((i % 28) + 1).padStart(2, '0')}`,
    },
    initialFen: START,
    moves: [
      {
        ply: 1,
        san: 'e4',
        fenAfter: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      },
      {
        ply: 2,
        san: 'e5',
        fenAfter: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
      },
      {
        ply: 3,
        san: 'Nf3',
        fenAfter: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2',
      },
      {
        ply: 4,
        san: 'Nc6',
        fenAfter: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3',
      },
    ],
    hasVariations: false,
    folderId: 'child',
    source: {
      fileName: `rehearsal-${i}.pgn`,
      importedAt: 1_700_000_000_000 + i,
      rawPgn,
    },
    revision: 1,
    platform: 'pgn',
    externalId: null,
    unknownFields: null,
    annotations: null,
  };
}

/** Deterministic historical library JSON for a given size. */
export function buildRehearsalLibraryJson(gameCount: number): string {
  if (!Number.isInteger(gameCount) || gameCount < 0 || gameCount > 50_000) {
    throw new Error('fixture_size_invalid');
  }
  return JSON.stringify({
    version: 2,
    folders: [folder('child', 'root'), folder('root', null)],
    games: Array.from({ length: gameCount }, (_, i) => synthGame(i)),
    syncDeletedIds: [],
    future: null,
  });
}
