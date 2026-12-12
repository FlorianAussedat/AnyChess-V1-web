import type { StoredGameRecord } from '../types.ts';

const START =
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** Synthetic legal mini-game; vary index for distinct fingerprints. */
export function synthGame(
  index: number,
  options?: {
    comments?: boolean;
    variations?: boolean;
    platform?: StoredGameRecord['platform'];
    externalId?: string;
    folderId?: string | null;
    unknown?: Record<string, unknown>;
    annotations?: StoredGameRecord['annotations'];
    id?: string;
  },
): StoredGameRecord {
  const white = `White_${index}`;
  const black = `Black_${index}`;
  const comment = options?.comments ? `{ note ${index} }` : '';
  const variation = options?.variations ? ' (1. e4 e5 2. Nf3)' : '';
  const movetext = options?.variations
    ? `1. e4${comment} e5 2. Nf3${variation} Nc6 *`
    : `1. e4${comment} e5 2. Nf3 Nc6 *`;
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
      comment: options?.comments ? `note ${index}` : undefined,
      nags: options?.comments ? ['$1'] : undefined,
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
    id: options?.id ?? `game_${index}`,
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
    hasVariations: Boolean(options?.variations),
    folderId: options?.folderId,
    source: {
      fileName: `synth-${index}.pgn`,
      importedAt: 1_700_000_000_000 + index,
      rawPgn,
    },
    revision: 1,
    platform: options?.platform ?? 'pgn',
    externalId: options?.externalId,
    unknownFields: options?.unknown,
    annotations: options?.annotations,
  };
}

export function largePgnGame(index = 0): StoredGameRecord {
  const base = synthGame(index, { comments: true, variations: true });
  const filler = Array.from({ length: 200 }, (_, i) => `{filler ${i} ${'x'.repeat(40)}}`).join(
    ' ',
  );
  const rawPgn = `${base.source.rawPgn}\n${filler}`;
  return {
    ...base,
    id: `large_${index}`,
    source: { ...base.source, rawPgn },
    fingerprint: `${base.fingerprint}|large`,
  };
}
