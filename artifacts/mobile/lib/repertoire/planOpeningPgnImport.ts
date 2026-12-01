/**
 * Plan an openings multivariant PGN import: expand variants, name lines,
 * detect duplicates (destination + within batch), summarise for confirmation.
 */
import {
  extractOpeningLinesFromPgn,
  type ExtractedOpeningLine,
  type InvalidOpeningBranch,
} from './extractOpeningLinesFromPgn.ts';
import {
  findOpeningDuplicates,
  type OpeningDuplicateMatch,
} from './openingDuplicateDetection.ts';
import {
  openingChessIdentityFromPgn,
  sameOpeningChessContent,
  type OpeningChessIdentity,
} from './openingChessIdentity.ts';
import { MAX_OPENING_PGN_IMPORT_BYTES } from './openingPgnLimits.ts';
import { assignUniqueOpeningLineNames } from './suggestOpeningLineName.ts';
import type { RepertoireSide, StoredPgnFile } from './storage/types.ts';

export type OpeningImportDuplicatePolicy = 'skip' | 'import' | 'cancel';

export type PlannedOpeningImportLine = {
  key: string;
  gameIndex: number;
  branchIndex: number;
  suggestedName: string;
  pgnText: string;
  startFen: string;
  sans: string[];
  identity: OpeningChessIdentity | null;
  duplicateOfExisting: OpeningDuplicateMatch[];
  duplicateOfBatchKeys: string[];
  isDuplicate: boolean;
};

export type OpeningPgnImportPlan = {
  ok: boolean;
  gamesDetected: number;
  linesDetected: number;
  invalidCount: number;
  duplicateCount: number;
  truncated: boolean;
  syntaxError?: string;
  sizeError?: string;
  invalid: InvalidOpeningBranch[];
  lines: PlannedOpeningImportLine[];
  /** Lines that would be written after applying duplicate policy `skip`. */
  importableWhenSkippingDuplicates: PlannedOpeningImportLine[];
};

export type PlanOpeningPgnImportInput = {
  pgnText: string;
  side: RepertoireSide | null;
  existingFiles: readonly StoredPgnFile[];
  /** Limit duplicate scan to this folder (destination). */
  destinationFolderId?: string | null;
  folderSideById?: ReadonlyMap<string, RepertoireSide | null>;
  locale?: 'fr' | 'en';
};

function utf8Bytes(text: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
  return Buffer.byteLength(text, 'utf8');
}

export function planOpeningPgnImport(
  input: PlanOpeningPgnImportInput,
): OpeningPgnImportPlan {
  const size = utf8Bytes(input.pgnText);
  if (size > MAX_OPENING_PGN_IMPORT_BYTES) {
    return {
      ok: false,
      gamesDetected: 0,
      linesDetected: 0,
      invalidCount: 0,
      duplicateCount: 0,
      truncated: false,
      sizeError: `PGN exceeds ${MAX_OPENING_PGN_IMPORT_BYTES} bytes.`,
      invalid: [],
      lines: [],
      importableWhenSkippingDuplicates: [],
    };
  }

  const extracted = extractOpeningLinesFromPgn(input.pgnText);
  if (extracted.syntaxError) {
    return {
      ok: false,
      gamesDetected: 0,
      linesDetected: 0,
      invalidCount: 0,
      duplicateCount: 0,
      truncated: false,
      syntaxError: extracted.syntaxError,
      invalid: [],
      lines: [],
      importableWhenSkippingDuplicates: [],
    };
  }

  const names = assignUniqueOpeningLineNames(extracted.lines, {
    locale: input.locale,
  });

  const destFiles = input.destinationFolderId
    ? input.existingFiles.filter((f) => f.folderId === input.destinationFolderId)
    : input.existingFiles;

  const batchIdentities: {
    key: string;
    identity: OpeningChessIdentity | null;
  }[] = [];

  const planned: PlannedOpeningImportLine[] = extracted.lines.map((line, i) => {
    const key = `g${line.gameIndex}-b${line.branchIndex}-${i}`;
    const identity = openingChessIdentityFromPgn(line.pgnText, input.side);
    const duplicateOfExisting =
      identity && identity.mainlineSans.length > 0
        ? findOpeningDuplicates({
            pgnText: line.pgnText,
            side: input.side,
            files: destFiles,
            folderSideById: input.folderSideById,
          })
        : [];

    const duplicateOfBatchKeys: string[] = [];
    if (identity) {
      for (const prev of batchIdentities) {
        if (!prev.identity) continue;
        if (sameOpeningChessContent(identity, prev.identity)) {
          duplicateOfBatchKeys.push(prev.key);
        }
      }
    }
    batchIdentities.push({ key, identity });

    const isDuplicate =
      duplicateOfExisting.length > 0 || duplicateOfBatchKeys.length > 0;

    return {
      key,
      gameIndex: line.gameIndex,
      branchIndex: line.branchIndex,
      suggestedName: names[i]!,
      pgnText: line.pgnText,
      startFen: line.startFen,
      sans: line.sans,
      identity,
      duplicateOfExisting,
      duplicateOfBatchKeys,
      isDuplicate,
    };
  });

  // Within-batch: keep first occurrence; mark later ones as duplicates.
  const seenFingerprints = new Set<string>();
  for (const line of planned) {
    const fp = line.identity?.fingerprint;
    if (!fp) continue;
    if (seenFingerprints.has(fp)) {
      line.isDuplicate = true;
    } else {
      seenFingerprints.add(fp);
    }
  }

  const importableWhenSkippingDuplicates = planned.filter((l) => {
    if (!l.identity || l.identity.mainlineSans.length === 0) return false;
    if (l.duplicateOfExisting.length > 0) return false;
    // First occurrence in batch only
    const fp = l.identity.fingerprint;
    const first = planned.find(
      (x) => x.identity?.fingerprint === fp && x.identity.mainlineSans.length > 0,
    );
    return first?.key === l.key;
  });

  const duplicateCount = planned.filter((l) => l.isDuplicate).length;
  const ok =
    !extracted.truncated &&
    extracted.invalid.length === 0 &&
    planned.length > 0;

  return {
    ok: ok || (planned.length > 0 && !extracted.truncated),
    gamesDetected: extracted.gamesDetected,
    linesDetected: planned.length,
    invalidCount: extracted.invalid.length,
    duplicateCount,
    truncated: extracted.truncated,
    invalid: extracted.invalid,
    lines: planned,
    importableWhenSkippingDuplicates,
  };
}

export function selectLinesForImport(
  plan: OpeningPgnImportPlan,
  policy: OpeningImportDuplicatePolicy,
): PlannedOpeningImportLine[] | null {
  if (policy === 'cancel') return null;
  if (policy === 'skip') return plan.importableWhenSkippingDuplicates;
  // import despite duplicates — still skip empty / identity-less lines
  return plan.lines.filter(
    (l) => l.identity && l.identity.mainlineSans.length > 0,
  );
}

/** Filename stem for a planned line. */
export function openingImportFilename(
  displayName: string,
  index: number,
): string {
  const stem = displayName
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .trim()
    .slice(0, 60);
  return `${stem || `line-${index + 1}`}.pgn`;
}

export type { ExtractedOpeningLine };
