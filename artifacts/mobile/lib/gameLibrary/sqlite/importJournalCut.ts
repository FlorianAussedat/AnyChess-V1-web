/**
 * Rehearsal-only deterministic cut on the import journal.
 * This throws after the first committed import batch. It does not kill the process.
 * Restore frontiers such as after_prepare are not used here.
 */
import type { ImportedChessGame } from '../types.ts';
import { isProductRehearsalRuntime } from './isolatedRuntime.ts';
import { importJournalKey } from './importAdmission.ts';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

let armed = false;

export function armImportJournalCut(): void {
  if (!isProductRehearsalRuntime()) throw new Error('rehearsal_only');
  armed = true;
}

export function clearImportJournalCut(): void {
  armed = false;
}

export function isImportJournalCutArmed(): boolean {
  return armed;
}

/** Call after a committed import batch. One shot, so resume can finish the same journal. */
export function maybeCutImportJournal(cursor: number, total: number): void {
  if (!isProductRehearsalRuntime() || !armed) return;
  if (cursor < 8 || cursor >= total) return;
  armed = false;
  throw new Error(`import_journal_cut:${cursor}`);
}

export function importJournalLabel(generation: string, cursor: number, total: number): string {
  return `${importJournalKey(Number(generation))} ${cursor}/${total}`;
}

/** Nine deterministic games. The first batch commits eight rows and leaves the journal open. */
export function rehearsalImportGames(prefix = 'rehearsal-import'): ImportedChessGame[] {
  return Array.from({ length: 9 }, (_, index) => {
    const id = `${prefix}-${index}`;
    const white = `Import_${prefix}_${index}`;
    const black = `ImportBlack_${index}`;
    return {
      id,
      displayName: id,
      fingerprint: `${white}|${black}|*|2024.02.01|${id}|${START}|e4 e5 Nf3 Nc6`,
      headers: {
        white,
        black,
        result: '*',
        event: id,
        date: '2024.02.01',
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
        fileName: `${id}.pgn`,
        importedAt: 1_700_100_000_000 + index,
        rawPgn: `[Event "${id}"]\n[White "${white}"]\n[Black "${black}"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 *`,
      },
    };
  });
}

/** Test helper. */
export function __resetImportJournalCutForTests(): void {
  armed = false;
}
