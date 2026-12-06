/**
 * Import helpers for folder pedagogical sheets.
 * Extraction never mutates source PGN comments — read-only copy into the sheet.
 */
import { Chess } from 'chess.js';
import { parsePgn, type PgnMoveNode } from './pgnParser.ts';
import { fingerprintComment, normalizeCommentText } from '../pgnComments/fingerprint.ts';
import { pgnFileDisplayName, type StoredPgnFile } from './storage/types.ts';
import type {
  FolderSheetLink,
  FolderSheetOrientation,
  FolderSheetPosition,
  FolderSheetSourceKind,
} from './openingFolderSheet.ts';
import { validateAnalysisFen } from '../gameLibrary/validateAnalysisFen.ts';
import { DEFAULT_FEN } from './repertoireTree.ts';

export type FolderSheetImportCandidate = {
  id: string;
  text: string;
  fingerprint: string;
  source: FolderSheetSourceKind;
  sourceLabel?: string;
  link?: FolderSheetLink;
  position?: FolderSheetPosition;
  /** Short context for preview (file · SAN path). */
  previewContext?: string;
};

function splitImportedText(raw: string): string[] {
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  const parts = normalized
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length ? parts : [normalized];
}

export function candidatesFromPlainText(
  text: string,
  source: 'textImport' | 'fileImport',
  sourceLabel?: string,
): FolderSheetImportCandidate[] {
  return splitImportedText(text).map((chunk, index) => ({
    id: `${source}_${index}_${fingerprintComment(chunk)}`,
    text: chunk,
    fingerprint: fingerprintComment(chunk),
    source,
    sourceLabel,
  }));
}

function tryFenAfterPath(sans: string[], startFen = DEFAULT_FEN): string | null {
  try {
    const chess = new Chess(startFen);
    for (const san of sans) {
      const move = chess.move(san, { strict: false });
      if (!move) return null;
    }
    return chess.fen();
  } catch {
    return null;
  }
}

function orientationFromFen(fen: string): FolderSheetOrientation {
  const side = fen.split(/\s+/)[1];
  return side === 'b' ? 'black' : 'white';
}

function walkComments(
  node: PgnMoveNode | null,
  file: StoredPgnFile,
  gameIndex: number,
  idSeq: { n: number },
  sanPath: string[],
  headers: Record<string, string>,
  out: FolderSheetImportCandidate[],
): void {
  if (!node) return;
  const siblings: PgnMoveNode[] = [node, ...node.variations];
  for (const step of siblings) {
    idSeq.n += 1;
    const nodeId = `n${idSeq.n}`;
    const path = [...sanPath, step.san];
    const ply = path.length;
    const fen = tryFenAfterPath(path);
    const variantLabel =
      headers.Variation || headers.Opening || headers.Event || pgnFileDisplayName(file);

    const push = (slot: 'before' | 'after', text: string | undefined, rawComment?: string) => {
      const original = text?.trim();
      if (!original) return;
      // Keep directive-bearing text as annotation snapshot; body stays original (no rewrite).
      const fingerprint = fingerprintComment(original);
      const position: FolderSheetPosition | undefined = fen
        ? {
            fen,
            orientation: orientationFromFen(fen),
            pgnSnippet: path.join(' '),
            annotationComment: rawComment?.includes('%') ? rawComment : undefined,
          }
        : undefined;
      out.push({
        id: `${file.id}:${gameIndex}:${nodeId}:${slot}:${fingerprint}`,
        text: original,
        fingerprint,
        source: 'pgnComment',
        sourceLabel: pgnFileDisplayName(file),
        link: {
          fileId: file.id,
          fileName: pgnFileDisplayName(file),
          gameIndex,
          nodeId,
          slot,
          sanPath: path,
          variantLabel: String(variantLabel),
          ply,
        },
        position,
        previewContext: `${pgnFileDisplayName(file)} · ${path.join(' ')}`,
      });
    };
    push('before', step.commentBefore, step.commentBefore);
    push('after', step.comment, step.comment);
    walkComments(step.next, file, gameIndex, idSeq, path, headers, out);
  }
}

/** Collect selectable PGN comment units from repertoire files (read-only). */
export function collectFolderSheetPgnCandidates(
  files: readonly StoredPgnFile[],
): FolderSheetImportCandidate[] {
  const out: FolderSheetImportCandidate[] = [];
  for (const file of files) {
    try {
      const games = parsePgn(file.pgnText);
      games.forEach((game, gameIndex) => {
        walkComments(
          game.root,
          file,
          gameIndex,
          { n: 0 },
          [],
          game.headers as Record<string, string>,
          out,
        );
      });
    } catch {
      // Skip unreadable PGNs; never mutate them.
    }
  }
  return out;
}

export function dedupeImportCandidates(
  candidates: readonly FolderSheetImportCandidate[],
  existingFingerprints: ReadonlySet<string>,
): {
  unique: FolderSheetImportCandidate[];
  duplicateOfSheet: FolderSheetImportCandidate[];
  duplicateInBatch: FolderSheetImportCandidate[];
} {
  const seen = new Set<string>();
  const unique: FolderSheetImportCandidate[] = [];
  const duplicateOfSheet: FolderSheetImportCandidate[] = [];
  const duplicateInBatch: FolderSheetImportCandidate[] = [];
  for (const candidate of candidates) {
    const fp = candidate.fingerprint || fingerprintComment(candidate.text);
    if (existingFingerprints.has(fp)) {
      duplicateOfSheet.push(candidate);
      continue;
    }
    if (seen.has(fp)) {
      duplicateInBatch.push(candidate);
      continue;
    }
    seen.add(fp);
    unique.push(candidate);
  }
  return { unique, duplicateOfSheet, duplicateInBatch };
}

export function reorderCandidates(
  items: readonly FolderSheetImportCandidate[],
  from: number,
  to: number,
): FolderSheetImportCandidate[] {
  if (from < 0 || from >= items.length) return [...items];
  const next = [...items];
  const [item] = next.splice(from, 1);
  const clamped = Math.max(0, Math.min(to, next.length));
  next.splice(clamped, 0, item!);
  return next;
}

export function candidateFromManualFen(
  fenRaw: string,
  note: string,
  orientation: FolderSheetOrientation = 'white',
): FolderSheetImportCandidate | null {
  const fenCheck = validateAnalysisFen(fenRaw);
  if (!fenCheck.ok) return null;
  const text = normalizeCommentText(note) || fenCheck.fen;
  return {
    id: `fen_${fingerprintComment(fenCheck.fen + text + orientation)}`,
    text,
    fingerprint: fingerprintComment(text + '\n' + fenCheck.fen + '\n' + orientation),
    source: 'manual',
    position: { fen: fenCheck.fen, orientation, title: note.trim() || undefined },
    previewContext: fenCheck.fen,
  };
}
