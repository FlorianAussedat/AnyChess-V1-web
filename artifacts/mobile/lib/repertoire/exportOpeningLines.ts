/**
 * Openings PGN export — independent games or multivariant RAV grouping.
 *
 * Multivariant grouping merges lines that share the same start FEN and diverge
 * by prefix (not by transposition). Prefix-only terminals keep identity via
 * `[%anychess line-end]`. Conflicting annotations on a shared ply prevent merge
 * of that subgroup (those lines stay as separate games).
 */
import { Chess, type Move } from 'chess.js';
import {
  ANYCHESS_PGN_META,
  anyChessLineEndDirective,
  encodeAnyChessFavorite,
  encodeAnyChessFolderPath,
  encodeAnyChessSide,
  encodeAnyChessTags,
  type AnyChessPgnSide,
} from './anyChessPgnMeta.ts';
import {
  extractOpeningLinesFromPgn,
  serializeLinearOpeningPgn,
  type OpeningLinePlyAnnotation,
} from './extractOpeningLinesFromPgn.ts';
import { openingChessIdentityFromPgn } from './openingChessIdentity.ts';
import { DEFAULT_FEN } from './repertoireTree.ts';
import type { OpeningExportSource } from './resolveOpeningExportSelection.ts';
import type { RepertoireSide } from './storage/types.ts';

export type OpeningExportFormat = 'independent' | 'multivariant';

export type OpeningExportLineInput = {
  id: string;
  displayName: string;
  pgnText: string;
  side?: RepertoireSide | null;
  folderPath?: string | null;
  tags?: string[];
  favorite?: boolean;
};

export type OpeningExportResult = {
  pgnText: string;
  gameCount: number;
  lineCount: number;
  format: OpeningExportFormat;
  /** Lines that could not be merged into RAV (kept as independent games). */
  unmergedLineIds: string[];
  limitations: string[];
};

function normalizeFenKey(fen: string): string {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4) return DEFAULT_FEN.split(' ').slice(0, 4).join(' ');
  return parts.slice(0, 4).join(' ');
}

function escapeHeader(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function sanitizeComment(text: string): string {
  return text.replace(/}/g, '').trim();
}

function formatNag(nag: string): string {
  const trimmed = nag.trim();
  if (!trimmed) return '';
  return trimmed.startsWith('$') ? trimmed : `$${trimmed}`;
}

type PreparedLine = {
  id: string;
  displayName: string;
  startFen: string;
  sans: string[];
  moves: Move[];
  plyAnnotations: OpeningLinePlyAnnotation[];
  headers: Record<string, string>;
  side: AnyChessPgnSide | null;
  folderPath?: string;
  tags?: string[];
  favorite?: boolean;
};

function prepareLine(input: OpeningExportLineInput): PreparedLine | null {
  const extracted = extractOpeningLinesFromPgn(input.pgnText);
  const line = extracted.lines[0];
  if (!line || line.sans.length === 0) return null;

  // Prefer the first extracted line (studies may still hold RAV — flatten to primary path for independent;
  // for multivariant grouping we re-extract all paths below).
  const chess = new Chess(
    line.startFen === normalizeFenKey(DEFAULT_FEN) && !line.headers.FEN
      ? undefined
      : line.startFen,
  );
  const moves: Move[] = [];
  for (const san of line.sans) {
    try {
      const m = chess.move(san) as Move;
      if (!m) return null;
      moves.push(m);
    } catch {
      return null;
    }
  }

  const side =
    input.side === 'white' || input.side === 'black'
      ? input.side
      : null;

  const headers: Record<string, string> = { ...line.headers };
  headers.Opening = input.displayName;
  const sideTag = encodeAnyChessSide(side);
  if (sideTag) headers[ANYCHESS_PGN_META.side] = sideTag;
  const folder = encodeAnyChessFolderPath(input.folderPath);
  if (folder) headers[ANYCHESS_PGN_META.folderPath] = folder;
  const tags = encodeAnyChessTags(input.tags);
  if (tags) headers[ANYCHESS_PGN_META.tags] = tags;
  const fav = encodeAnyChessFavorite(input.favorite);
  if (fav) headers[ANYCHESS_PGN_META.favorite] = fav;

  return {
    id: input.id,
    displayName: input.displayName,
    startFen: line.startFen,
    sans: line.sans,
    moves,
    plyAnnotations: line.plyAnnotations,
    headers,
    side,
    folderPath: input.folderPath ?? undefined,
    tags: input.tags,
    favorite: input.favorite,
  };
}

/** Expand each source into all of its RAV lines (for multivariant rebuild). */
function expandSourceLines(input: OpeningExportLineInput): PreparedLine[] {
  const extracted = extractOpeningLinesFromPgn(input.pgnText);
  const out: PreparedLine[] = [];
  for (const [idx, line] of extracted.lines.entries()) {
    const prepared = prepareLine({
      ...input,
      id: `${input.id}#${idx}`,
      displayName:
        extracted.lines.length > 1
          ? `${input.displayName} — ${idx + 1}`
          : input.displayName,
      pgnText: line.pgnText,
    });
    if (prepared) out.push(prepared);
  }
  return out;
}

function annotationsCompatible(
  a: OpeningLinePlyAnnotation | undefined,
  b: OpeningLinePlyAnnotation | undefined,
): boolean {
  if (!a && !b) return true;
  const ca = (a?.comment ?? '').trim();
  const cb = (b?.comment ?? '').trim();
  if (ca && cb && ca !== cb) return false;
  const ba = (a?.commentBefore ?? '').trim();
  const bb = (b?.commentBefore ?? '').trim();
  if (ba && bb && ba !== bb) return false;
  const na = [...(a?.nags ?? [])].map(formatNag).sort().join(',');
  const nb = [...(b?.nags ?? [])].map(formatNag).sort().join(',');
  if (na && nb && na !== nb) return false;
  return true;
}

type TrieNode = {
  san: string | null;
  move: Move | null;
  annotation?: OpeningLinePlyAnnotation;
  /** Lines that terminate exactly here. */
  terminals: PreparedLine[];
  children: Map<string, TrieNode>;
};

function newTrie(): TrieNode {
  return { san: null, move: null, terminals: [], children: new Map() };
}

function insertLine(root: TrieNode, line: PreparedLine): boolean {
  let node = root;
  for (let i = 0; i < line.sans.length; i += 1) {
    const san = line.sans[i]!;
    const ann = line.plyAnnotations[i];
    let child = node.children.get(san);
    if (!child) {
      child = {
        san,
        move: line.moves[i]!,
        annotation: ann,
        terminals: [],
        children: new Map(),
      };
      node.children.set(san, child);
    } else if (!annotationsCompatible(child.annotation, ann)) {
      return false;
    } else if (!child.annotation && ann) {
      child.annotation = ann;
    }
    node = child;
  }
  node.terminals.push(line);
  return true;
}

function emitMoveNumber(move: Move, force: boolean, parts: string[]): void {
  const fields = move.before.split(' ');
  const number = Number(fields[5]) || 1;
  if (move.color === 'w') parts.push(`${number}.`);
  else if (force) parts.push(`${number}...`);
}

function emitAnnotatedMove(
  move: Move,
  ann: OpeningLinePlyAnnotation | undefined,
  forceNumber: boolean,
  parts: string[],
  extraComment?: string,
): void {
  if (ann?.commentBefore) {
    const body = sanitizeComment(ann.commentBefore);
    if (body) parts.push(`{${body}}`);
  }
  emitMoveNumber(move, forceNumber, parts);
  parts.push(move.san);
  if (ann?.nags) {
    for (const nag of ann.nags) {
      const formatted = formatNag(nag);
      if (formatted) parts.push(formatted);
    }
  }
  const chunks: string[] = [];
  if (ann?.comment) chunks.push(sanitizeComment(ann.comment));
  if (extraComment) chunks.push(sanitizeComment(extraComment));
  const body = chunks.filter(Boolean).join(' ').trim();
  if (body) parts.push(`{${body}}`);
}

/**
 * Serialize trie: first child is main line; others are RAV alternatives to that move.
 * Terminals that also have children get a line-end marker on their last ply.
 */
function writeTrieChildren(
  parent: TrieNode,
  childSans: string[],
  parts: string[],
  forceNumber: boolean,
): void {
  if (childSans.length === 0) return;
  const mainSan = childSans[0]!;
  const main = parent.children.get(mainSan)!;
  const isTerminalPrefix =
    main.terminals.length > 0 && main.children.size > 0;
  const endDirective = isTerminalPrefix
    ? anyChessLineEndDirective(main.terminals[0]?.displayName)
    : undefined;
  emitAnnotatedMove(
    main.move!,
    main.annotation,
    forceNumber,
    parts,
    endDirective,
  );

  for (let i = 1; i < childSans.length; i += 1) {
    const side = parent.children.get(childSans[i]!)!;
    parts.push('(');
    const sideTerminalPrefix =
      side.terminals.length > 0 && side.children.size > 0;
    emitAnnotatedMove(
      side.move!,
      side.annotation,
      true,
      parts,
      sideTerminalPrefix
        ? anyChessLineEndDirective(side.terminals[0]?.displayName)
        : undefined,
    );
    writeTrieChildren(side, [...side.children.keys()], parts, false);
    // Pure terminal variation (no children): done.
    parts.push(')');
  }

  writeTrieChildren(main, [...main.children.keys()], parts, false);
}

function serializeTrieGame(
  startFen: string,
  root: TrieNode,
  headers: Record<string, string>,
): string {
  const hdr: Record<string, string> = {
    Event: 'AnyChess Opening',
    Site: 'AnyChess',
    Result: '*',
    ...headers,
  };
  if (normalizeFenKey(startFen) !== normalizeFenKey(DEFAULT_FEN)) {
    hdr.SetUp = '1';
    hdr.FEN = startFen;
  }
  const lines: string[] = [];
  const order = [
    'Event',
    'Site',
    'Date',
    'Round',
    'White',
    'Black',
    'Result',
    'ECO',
    'Opening',
    'Variation',
    'SetUp',
    'FEN',
    ANYCHESS_PGN_META.side,
    ANYCHESS_PGN_META.folderPath,
    ANYCHESS_PGN_META.tags,
    ANYCHESS_PGN_META.favorite,
  ];
  const seen = new Set<string>();
  for (const key of order) {
    const val = hdr[key];
    if (val != null && val !== '') {
      lines.push(`[${key} "${escapeHeader(val)}"]`);
      seen.add(key);
    }
  }
  for (const [key, val] of Object.entries(hdr)) {
    if (seen.has(key) || val == null || val === '') continue;
    lines.push(`[${key} "${escapeHeader(val)}"]`);
  }
  lines.push('');
  const parts: string[] = [];
  writeTrieChildren(root, [...root.children.keys()], parts, true);
  parts.push(hdr.Result || '*');
  lines.push(parts.join(' ').replace(/\s+\(/g, ' (').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')'));
  lines.push('');
  return lines.join('\n');
}

function serializeIndependent(line: PreparedLine): string {
  return serializeLinearOpeningPgn({
    headers: {
      ...line.headers,
      Opening: line.displayName,
    },
    startFen: line.startFen,
    moves: line.moves,
    plyAnnotations: line.plyAnnotations,
  });
}

export function exportOpeningLines(
  inputs: readonly OpeningExportLineInput[],
  format: OpeningExportFormat,
): OpeningExportResult {
  const limitations: string[] = [];
  const independentGames: string[] = [];
  let lineCount = 0;
  const unmergedLineIds: string[] = [];

  if (format === 'independent') {
    for (const input of inputs) {
      // Flatten each study into its linear branches as separate games.
      const expanded = expandSourceLines(input);
      if (expanded.length === 0) {
        const identity = openingChessIdentityFromPgn(input.pgnText, input.side);
        if (identity && identity.mainlineSans.length > 0) {
          // Fallback: export raw text with enriched headers.
          independentGames.push(input.pgnText.trim());
          lineCount += 1;
        }
        continue;
      }
      for (const line of expanded) {
        independentGames.push(serializeIndependent(line));
        lineCount += 1;
      }
    }
    limitations.push(
      'Independent format: each opening line is a separate PGN game; RAV structure is flattened.',
    );
    return {
      pgnText: independentGames.filter(Boolean).join('\n\n'),
      gameCount: independentGames.length,
      lineCount,
      format,
      unmergedLineIds,
      limitations,
    };
  }

  // Multivariant: expand all lines, group by start FEN + side, try trie merge.
  const prepared: PreparedLine[] = [];
  for (const input of inputs) {
    prepared.push(...expandSourceLines(input));
  }
  lineCount = prepared.length;

  const groups = new Map<string, PreparedLine[]>();
  for (const line of prepared) {
    const key = `${line.side ?? 'none'}|${normalizeFenKey(line.startFen)}`;
    const list = groups.get(key) ?? [];
    list.push(line);
    groups.set(key, list);
  }

  const games: string[] = [];
  for (const [, group] of groups) {
    if (group.length === 1) {
      games.push(serializeIndependent(group[0]!));
      continue;
    }

    // Greedy: try to insert all; on conflict, spill conflicting lines out.
    const root = newTrie();
    const merged: PreparedLine[] = [];
    const spilled: PreparedLine[] = [];
    // Prefer longer lines first so shorter prefix terminals attach cleanly.
    const ordered = [...group].sort((a, b) => b.sans.length - a.sans.length);
    for (const line of ordered) {
      const ok = insertLine(root, line);
      if (ok) merged.push(line);
      else spilled.push(line);
    }

    if (merged.length >= 2 && root.children.size > 0) {
      const headers: Record<string, string> = {
        Opening: merged[0]!.displayName,
      };
      const sideTag = encodeAnyChessSide(merged[0]!.side);
      if (sideTag) headers[ANYCHESS_PGN_META.side] = sideTag;
      games.push(
        serializeTrieGame(merged[0]!.startFen, root, headers),
      );
      for (const line of spilled) {
        games.push(serializeIndependent(line));
        unmergedLineIds.push(line.id);
      }
      if (spilled.length) {
        limitations.push(
          'Some lines kept separate because shared-ply annotations conflicted.',
        );
      }
    } else {
      for (const line of group) {
        games.push(serializeIndependent(line));
        unmergedLineIds.push(line.id);
      }
    }
  }

  limitations.push(
    'Multivariant format may share one Opening header per merged game; per-line names of prefix terminals are preserved via [%anychess line-end].',
  );
  limitations.push(
    'Transpositions are not merged — only common move-order prefixes.',
  );

  return {
    pgnText: games.filter(Boolean).join('\n\n'),
    gameCount: games.length,
    lineCount,
    format,
    unmergedLineIds,
    limitations,
  };
}

/** Build export inputs from resolved sources + optional enrichment. */
export function openingExportInputsFromSources(
  sources: readonly OpeningExportSource[],
  opts?: {
    sideByFolderId?: ReadonlyMap<string, RepertoireSide | null>;
    folderPathById?: ReadonlyMap<string, string>;
    tagsByFileId?: ReadonlyMap<string, string[]>;
    favoriteByFileId?: ReadonlyMap<string, boolean>;
  },
): OpeningExportLineInput[] {
  return sources.map((s) => ({
    id: s.id,
    displayName: s.displayName?.trim() || s.filename,
    pgnText: s.pgnText,
    side: opts?.sideByFolderId?.get(s.folderId) ?? null,
    folderPath: opts?.folderPathById?.get(s.folderId) ?? null,
    tags: opts?.tagsByFileId?.get(s.id),
    favorite: opts?.favoriteByFileId?.get(s.id),
  }));
}
