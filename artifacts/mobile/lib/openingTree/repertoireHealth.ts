/**
 * Lot 07 — optional repertoire health diagnostic.
 * Objective, verifiable issues only. No missing-variant suggestions.
 * Never mutates / merges / deletes sources.
 */
import { Chess } from 'chess.js';
import type { RepertoireFolder, StoredPgnFile } from '../repertoire/storage/types.ts';
import { parsePgn } from '../repertoire/pgnParser.ts';
import { blockIdentityFingerprint } from '../repertoire/openingFolderSheet.ts';
import type { OpeningTreeSkippedLine } from './types.ts';

export type RepertoireHealthSeverity = 'info' | 'warning' | 'error';

export type RepertoireHealthIssue = {
  id: string;
  severity: RepertoireHealthSeverity;
  code:
    | 'pgn-unreadable'
    | 'illegal-move'
    | 'invalid-fen'
    | 'exact-duplicate'
    | 'missing-folder'
    | 'obsolete-reference'
    | 'skipped-tree-line';
  messageKey: string;
  /** Optional source pointer for the user to open/fix. */
  fileId?: string;
  folderId?: string;
  pathId?: string;
  detail?: string;
};

export type RepertoireHealthReport = {
  issues: RepertoireHealthIssue[];
  checkedFiles: number;
  builtAtIso: string;
};

export function buildRepertoireHealthReport(input: {
  folders: readonly RepertoireFolder[];
  files: readonly StoredPgnFile[];
  skippedTreeLines?: readonly OpeningTreeSkippedLine[];
  nowMs?: number;
}): RepertoireHealthReport {
  const issues: RepertoireHealthIssue[] = [];
  const folderIds = new Set(input.folders.map((f) => f.id));
  const fingerprints = new Map<string, string[]>();

  for (const file of input.files) {
    if (!folderIds.has(file.folderId)) {
      issues.push({
        id: `missing-folder:${file.id}`,
        severity: 'error',
        code: 'missing-folder',
        messageKey: 'openings.treeHealthMissingFolder',
        fileId: file.id,
        folderId: file.folderId,
      });
    }

    const text = file.pgnText ?? '';
    if (!text.trim()) {
      issues.push({
        id: `empty:${file.id}`,
        severity: 'warning',
        code: 'pgn-unreadable',
        messageKey: 'openings.treeHealthEmptyPgn',
        fileId: file.id,
      });
      continue;
    }

    try {
      const games = parsePgn(text);
      if (games.length === 0) {
        issues.push({
          id: `unreadable:${file.id}`,
          severity: 'error',
          code: 'pgn-unreadable',
          messageKey: 'openings.treeHealthUnreadablePgn',
          fileId: file.id,
        });
      }
    } catch (err) {
      issues.push({
        id: `parse:${file.id}`,
        severity: 'error',
        code: 'pgn-unreadable',
        messageKey: 'openings.treeHealthUnreadablePgn',
        fileId: file.id,
        detail: err instanceof Error ? err.message : String(err),
      });
    }

    if (file.summary?.parseSucceeded === false) {
      issues.push({
        id: `summary-fail:${file.id}`,
        severity: 'error',
        code: 'pgn-unreadable',
        messageKey: 'openings.treeHealthUnreadablePgn',
        fileId: file.id,
      });
    }

    try {
      const fp = blockIdentityFingerprint({ text });
      const list = fingerprints.get(fp) ?? [];
      list.push(file.id);
      fingerprints.set(fp, list);
    } catch {
      // fingerprint failure is informational only
    }
  }

  for (const [, ids] of fingerprints) {
    if (ids.length < 2) continue;
    for (const fileId of ids) {
      issues.push({
        id: `dup:${fileId}`,
        severity: 'warning',
        code: 'exact-duplicate',
        messageKey: 'openings.treeHealthExactDuplicate',
        fileId,
        detail: ids.filter((id) => id !== fileId).join(','),
      });
    }
  }

  for (const skipped of input.skippedTreeLines ?? []) {
    issues.push({
      id: `skip:${skipped.lineKey}:${skipped.reason}`,
      severity: skipped.reason === 'invalid-start-fen' ? 'error' : 'warning',
      code:
        skipped.reason === 'invalid-start-fen' ? 'invalid-fen' : 'illegal-move',
      messageKey:
        skipped.reason === 'invalid-start-fen'
          ? 'openings.treeHealthInvalidFen'
          : 'openings.treeHealthIllegalMove',
      fileId: skipped.fileId,
      pathId: skipped.pathId,
      detail: skipped.failedSan,
    });
  }

  // Sort: errors first.
  const rank = (s: RepertoireHealthSeverity) =>
    s === 'error' ? 0 : s === 'warning' ? 1 : 2;
  issues.sort((a, b) => rank(a.severity) - rank(b.severity) || a.id.localeCompare(b.id));

  return {
    issues,
    checkedFiles: input.files.length,
    builtAtIso: new Date(input.nowMs ?? Date.now()).toISOString(),
  };
}

/** Guard: health report must never recommend missing openings/variants. */
export function healthReportSuggestsMissingVariants(
  report: RepertoireHealthReport,
): boolean {
  const banned = /missing.?variant|variante.?manquante|add.?opening|ajouter.?ouverture/i;
  return report.issues.some(
    (i) => banned.test(i.messageKey) || banned.test(i.detail ?? ''),
  );
}

/** Validate a pasted FEN without mutating repertoire. */
export function isValidFenString(raw: string): boolean {
  try {
    new Chess(raw.includes(' ') ? raw : `${raw} w - - 0 1`);
    return true;
  } catch {
    return false;
  }
}
