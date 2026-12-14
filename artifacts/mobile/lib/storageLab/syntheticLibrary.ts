/** Deterministic synthetic GameLibrary v2 document for lab sizes (Metro-safe). */

const START =
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function synthGame(index: number) {
  const white = `White_${index}`;
  const black = `Black_${index}`;
  const comment = `{ note ${index} }`;
  const variation = ' (1. e4 e5 2. Nf3)';
  const movetext = `1. e4${comment} e5 2. Nf3${variation} Nc6 *`;
  const rawPgn = [
    `[Event "Synth ${index}"]`,
    `[White "${white}"]`,
    `[Black "${black}"]`,
    `[Result "*"]`,
    `[Date "2024.01.${String((index % 28) + 1).padStart(2, '0')}"]`,
    '',
    movetext,
  ].join('\n');
  const moves = [
    {
      ply: 1,
      san: 'e4',
      fenAfter: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      comment: `note ${index}`,
      nags: ['$1'],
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
  ];
  return {
    id: 'g' + index,
    displayName: `Synth ${index}`,
    fingerprint: `${white}|${black}|*|2024.01.${String((index % 28) + 1).padStart(2, '0')}|Synth ${index}|${START}|e4 e5 Nf3 Nc6`,
    headers: {
      white,
      black,
      result: '*',
      event: `Synth ${index}`,
      date: `2024.01.${String((index % 28) + 1).padStart(2, '0')}`,
    },
    initialFen: START,
    moves,
    hasVariations: true,
    folderId: 'child',
    source: {
      fileName: `synth-${index}.pgn`,
      importedAt: 1_700_000_000_000 + index,
      rawPgn,
    },
    revision: 1,
    platform: 'pgn' as const,
    externalId: undefined,
    annotations: [
      {
        kind: 'board' as const,
        updatedAt: 1,
        payload: { arrows: ['Ge2e4'], squares: ['Re4'], comment: 'é♞' + index },
      },
    ],
    analysis: { hasBeenAnalyzed: true, analyzedAt: 2, profileId: 'fast' },
    extra: index % 2 ? null : { future: [1, 2] },
  };
}

export function syntheticLibrary(n: number) {
  const folder = (id: string, parentId: string | null) => ({
    id,
    name: id,
    parentId,
    createdAt: 1,
    updatedAt: 2,
    extension: null,
  });
  return {
    version: 2 as const,
    folders: [folder('child', 'root'), folder('root', null)],
    games: Array.from({ length: n }, (_, i) => ({
      ...synthGame(i < 2 ? 0 : i),
      id: 'g' + i,
    })),
    syncDeletedIds: ['old', 'removed'],
    future: null,
  };
}
