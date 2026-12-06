/**
 * Import helpers for folder pedagogical sheets.
 * Extraction never mutates source PGN comments — read-only copy into the sheet.
 *
 * Node ids follow the same DFS as `parseReaderPgn` / `collectPgnCommentUnits`
 * (`n1`, `n2`, … per game). Study loads game 0 only — see `studyHrefForLink`.
 */
import { Chess } from 'chess.js';
import { parsePgn, type PgnMoveNode } from './pgnParser.ts';
import { fingerprintComment, normalizeCommentText } from '../pgnComments/fingerprint.ts';
import { pgnFileDisplayName, type StoredPgnFile } from './storage/types.ts';
import {
  blockIdentityFingerprint,
  type FolderSheetLink,
  type FolderSheetOrientation,
  type FolderSheetPosition,
  type FolderSheetSourceKind,
} from './openingFolderSheet.ts';
import { validateAnalysisFen } from '../gameLibrary/validateAnalysisFen.ts';
import { STANDARD_START_FEN } from '../gameReader/parseReaderPgn.ts';
import { buildViewCourseHref } from '../openingExerciseNav/parkedExercise.ts';
import type { RepertoireSide } from './storage/types.ts';

export type FolderSheetImportCandidate = {
  id: string;
  text: string;
  fingerprint: string;
  source: FolderSheetSourceKind;
  sourceLabel?: string;
  link?: FolderSheetLink;
  position?: FolderSheetPosition;
  /** Short context for preview (file · SAN path · slot). */
  previewContext?: string;
};

export type CollectFolderSheetOptions = {
  /** Preferred board orientation (repertoire side); user can override later. */
  defaultOrientation?: FolderSheetOrientation;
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

/** Start FEN for a PGN game — mirrors `parseReaderPgn` header rules. */
export function startFenFromPgnHeaders(headers: Record<string, string>): string {
  const fenHeader =
    typeof headers.FEN === 'string' && headers.FEN.trim() && headers.FEN.trim() !== '?'
      ? headers.FEN.trim()
      : undefined;
  const setup = headers.SetUp === '1';
  if (setup && fenHeader) return fenHeader;
  return fenHeader ?? STANDARD_START_FEN;
}

export function repertoireSideToOrientation(
  side: RepertoireSide | null | undefined,
): FolderSheetOrientation {
  return side === 'black' ? 'black' : 'white';
}

export function candidatesFromPlainText(
  text: string,
  source: 'textImport' | 'fileImport',
  sourceLabel?: string,
): FolderSheetImportCandidate[] {
  return splitImportedText(text).map((chunk, index) => {
    const fingerprint = blockIdentityFingerprint({ text: chunk });
    return {
      id: `${source}_${index}_${fingerprint}`,
      text: chunk,
      fingerprint,
      source,
      sourceLabel,
    };
  });
}

export function tryFenAfterPath(sans: string[], startFen = STANDARD_START_FEN): string | null {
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

function walkComments(
  node: PgnMoveNode | null,
  file: StoredPgnFile,
  gameIndex: number,
  idSeq: { n: number },
  sanPath: string[],
  parentNodeId: string | null,
  startFen: string,
  headers: Record<string, string>,
  defaultOrientation: FolderSheetOrientation,
  out: FolderSheetImportCandidate[],
): void {
  if (!node) return;
  const siblings: PgnMoveNode[] = [node, ...node.variations];
  for (const step of siblings) {
    idSeq.n += 1;
    const nodeId = `n${idSeq.n}`;
    const pathBefore = sanPath;
    const pathAfter = [...sanPath, step.san];
    const fenBefore = tryFenAfterPath(pathBefore, startFen);
    const fenAfter = tryFenAfterPath(pathAfter, startFen);
    const variantLabel =
      headers.Variation || headers.Opening || headers.Event || pgnFileDisplayName(file);

    const push = (
      slot: 'before' | 'after',
      text: string | undefined,
      rawComment: string | undefined,
    ) => {
      const original = text?.trim();
      if (!original) return;
      // before → position preceding the move; after → position after the move.
      const fen = slot === 'before' ? fenBefore : fenAfter;
      const linkSanPath = slot === 'before' ? pathBefore : pathAfter;
      const linkNodeId = slot === 'before' ? parentNodeId : nodeId;
      const ply = linkSanPath.length;
      const position: FolderSheetPosition | undefined = fen
        ? {
            fen,
            orientation: defaultOrientation,
            pgnSnippet: linkSanPath.join(' ') || '(start)',
            annotationComment: rawComment?.includes('%') ? rawComment : undefined,
          }
        : undefined;
      const link: FolderSheetLink = {
        fileId: file.id,
        fileName: pgnFileDisplayName(file),
        gameIndex,
        nodeId: linkNodeId ?? undefined,
        slot,
        sanPath: linkSanPath.length ? linkSanPath : undefined,
        variantLabel: String(variantLabel),
        ply,
      };
      const fingerprint = blockIdentityFingerprint({
        text: original,
        positionFen: fen ?? undefined,
        link,
      });
      out.push({
        id: `${file.id}:${gameIndex}:${nodeId}:${slot}:${fingerprint}`,
        text: original,
        fingerprint,
        source: 'pgnComment',
        sourceLabel: pgnFileDisplayName(file),
        link,
        position,
        previewContext: `${pgnFileDisplayName(file)} · ${
          linkSanPath.join(' ') || 'start'
        } · ${slot}`,
      });
    };
    push('before', step.commentBefore, step.commentBefore);
    push('after', step.comment, step.comment);
    walkComments(
      step.next,
      file,
      gameIndex,
      idSeq,
      pathAfter,
      nodeId,
      startFen,
      headers,
      defaultOrientation,
      out,
    );
  }
}

/** Collect selectable PGN comment units from repertoire files (read-only). */
export function collectFolderSheetPgnCandidates(
  files: readonly StoredPgnFile[],
  options?: CollectFolderSheetOptions,
): FolderSheetImportCandidate[] {
  const defaultOrientation = options?.defaultOrientation ?? 'white';
  const out: FolderSheetImportCandidate[] = [];
  for (const file of files) {
    try {
      const games = parsePgn(file.pgnText);
      games.forEach((game, gameIndex) => {
        const headers = game.headers as Record<string, string>;
        const startFen = startFenFromPgnHeaders(headers);
        walkComments(
          game.root,
          file,
          gameIndex,
          { n: 0 },
          [],
          null,
          startFen,
          headers,
          defaultOrientation,
          out,
        );
      });
    } catch {
      // Skip unreadable PGNs; never mutate them.
    }
  }
  return out;
}

/**
 * Deep-link to openings study using the same params as `buildViewCourseHref`.
 * Study only parses game 0 — returns null when gameIndex > 0 (FEN still on the sheet).
 */
export function studyHrefForLink(link: FolderSheetLink | undefined): string | null {
  if (!link?.fileId) return null;
  if ((link.gameIndex ?? 0) !== 0) return null;
  return buildViewCourseHref({
    fileId: link.fileId,
    nodeId: link.nodeId,
    ply: link.ply,
  });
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
    const fp =
      candidate.fingerprint ||
      blockIdentityFingerprint({
        text: candidate.text,
        positionFen: candidate.position?.fen,
        link: candidate.link,
      });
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
  const position: FolderSheetPosition = {
    fen: fenCheck.fen,
    orientation,
    title: note.trim() || undefined,
  };
  const fingerprint = blockIdentityFingerprint({
    text,
    positionFen: fenCheck.fen,
  });
  return {
    id: `fen_${fingerprint}`,
    text,
    fingerprint,
    source: 'manual',
    position,
    previewContext: fenCheck.fen,
  };
}

/** Build a candidate from the current study cursor (comment optional). */
export function candidateFromStudyPosition(input: {
  fileId: string;
  fileName?: string;
  nodeId?: string | null;
  sanPath?: string[];
  ply?: number;
  fen: string;
  orientation: FolderSheetOrientation;
  annotationComment?: string;
  note?: string;
}): FolderSheetImportCandidate | null {
  const fenCheck = validateAnalysisFen(input.fen);
  if (!fenCheck.ok) return null;
  const text =
    normalizeCommentText(input.note ?? '') ||
    input.sanPath?.join(' ') ||
    fenCheck.fen;
  const link: FolderSheetLink = {
    fileId: input.fileId,
    fileName: input.fileName,
    gameIndex: 0,
    nodeId: input.nodeId ?? undefined,
    sanPath: input.sanPath,
    ply: input.ply,
  };
  const position: FolderSheetPosition = {
    fen: fenCheck.fen,
    orientation: input.orientation,
    pgnSnippet: input.sanPath?.join(' '),
    annotationComment: input.annotationComment,
    title: input.note?.trim() || undefined,
  };
  const fingerprint = blockIdentityFingerprint({
    text,
    positionFen: fenCheck.fen,
    link,
  });
  return {
    id: `study_${fingerprint}`,
    text,
    fingerprint,
    source: 'manual',
    sourceLabel: input.fileName,
    link,
    position,
    previewContext: input.sanPath?.join(' ') || fenCheck.fen,
  };
}
