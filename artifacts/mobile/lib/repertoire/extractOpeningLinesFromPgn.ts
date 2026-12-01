/**
 * Expand multivariant PGN into distinct linear opening lines.
 *
 * Each RAV branch inherits its full common prefix. Comments / NAGs / %cal / %csl
 * on a shared prefix are copied onto every line that includes that prefix;
 * branch-only annotations stay on that branch alone.
 */
import { Chess, type Move } from 'chess.js';
import {
  parseAnyChessLineEnd,
  stripAnyChessLineEndDirective,
} from './anyChessPgnMeta.ts';
import {
  MAX_OPENING_PGN_IMPORT_GAMES,
  MAX_OPENING_PGN_IMPORT_LINES,
  MAX_OPENING_PGN_LINE_PLIES,
} from './openingPgnLimits.ts';
import { parsePgn, PgnSyntaxError, type PgnMoveNode } from './pgnParser.ts';
import { DEFAULT_FEN } from './repertoireTree.ts';
import type { PgnHeaders } from './types.ts';

export type OpeningLinePlyAnnotation = {
  ply: number;
  comment?: string;
  commentBefore?: string;
  nags: string[];
};

export type ExtractedOpeningLine = {
  gameIndex: number;
  branchIndex: number;
  startFen: string;
  sans: string[];
  plyAnnotations: OpeningLinePlyAnnotation[];
  headers: PgnHeaders;
  /** Linear English-SAN PGN for this line alone. */
  pgnText: string;
  /** Suggested display name when a line-end marker carried one. */
  lineEndName?: string;
};

export type InvalidOpeningBranch = {
  gameIndex: number;
  branchIndex: number;
  prefixSans: string[];
  offendingSan: string;
  message: string;
};

export type ExtractOpeningLinesResult = {
  gamesDetected: number;
  lines: ExtractedOpeningLine[];
  invalid: InvalidOpeningBranch[];
  truncated: boolean;
  syntaxError?: string;
};

type WalkPly = {
  san: string;
  move: Move;
  comment?: string;
  commentBefore?: string;
  nags: string[];
};

function normalizeFen(fen: string): string {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4) return DEFAULT_FEN;
  const full =
    parts.length >= 6
      ? fen.trim()
      : `${parts[0]} ${parts[1]} ${parts[2]} ${parts[3]} 0 1`;
  try {
    return new Chess(full).fen();
  } catch {
    return DEFAULT_FEN;
  }
}

function startFenFromHeaders(headers: PgnHeaders): string | null {
  if (headers.SetUp === '1' && headers.FEN) {
    try {
      // eslint-disable-next-line no-new
      new Chess(headers.FEN);
      return normalizeFen(headers.FEN);
    } catch {
      return null;
    }
  }
  return DEFAULT_FEN;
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

const HEADER_ORDER = [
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
  'AnyChessSide',
  'AnyChessFolder',
  'AnyChessTags',
  'AnyChessFavorite',
];

/** Serialize one linear validated line to PGN (English SAN). */
export function serializeLinearOpeningPgn(input: {
  headers: PgnHeaders;
  startFen: string;
  moves: Move[];
  plyAnnotations: OpeningLinePlyAnnotation[];
  result?: string;
}): string {
  const headers: PgnHeaders = {
    Event: 'AnyChess Opening',
    Site: 'AnyChess',
    Result: input.result ?? '*',
    ...input.headers,
  };
  const start = normalizeFen(input.startFen);
  if (start !== normalizeFen(DEFAULT_FEN)) {
    headers.SetUp = '1';
    headers.FEN = start;
  } else {
    delete headers.SetUp;
    delete headers.FEN;
  }
  if (!headers.Result) headers.Result = '*';

  const lines: string[] = [];
  const seen = new Set<string>();
  for (const key of HEADER_ORDER) {
    const val = headers[key];
    if (val != null && val !== '') {
      lines.push(`[${key} "${escapeHeader(val)}"]`);
      seen.add(key);
    }
  }
  for (const [key, val] of Object.entries(headers)) {
    if (seen.has(key) || val == null || val === '') continue;
    lines.push(`[${key} "${escapeHeader(val)}"]`);
  }
  lines.push('');

  const byPly = new Map<number, OpeningLinePlyAnnotation>();
  for (const ann of input.plyAnnotations) byPly.set(ann.ply, ann);

  const parts: string[] = [];
  input.moves.forEach((move, ply) => {
    const ann = byPly.get(ply);
    if (ann?.commentBefore) {
      const body = sanitizeComment(ann.commentBefore);
      if (body) parts.push(`{${body}}`);
    }
    const fields = move.before.split(' ');
    const number = Number(fields[5]) || 1;
    if (move.color === 'w') parts.push(`${number}.`);
    else if (ply === 0) parts.push(`${number}...`);
    parts.push(move.san);
    if (ann?.nags) {
      for (const nag of ann.nags) {
        const formatted = formatNag(nag);
        if (formatted) parts.push(formatted);
      }
    }
    if (ann?.comment) {
      const body = sanitizeComment(ann.comment);
      if (body) parts.push(`{${body}}`);
    }
  });
  parts.push(headers.Result || '*');
  lines.push(parts.join(' '));
  lines.push('');
  return lines.join('\n');
}

function cloneHeaders(headers: PgnHeaders): PgnHeaders {
  return { ...headers };
}

/**
 * Recursively walk a parsed move tree. Emits a line at each leaf and whenever
 * an AnyChess line-end marker marks a prefix terminal.
 */
function walkBranch(
  node: PgnMoveNode | null,
  startFen: string,
  prefix: WalkPly[],
  headers: PgnHeaders,
  gameIndex: number,
  state: {
    lines: ExtractedOpeningLine[];
    invalid: InvalidOpeningBranch[];
    truncated: boolean;
    nextBranch: number;
  },
): void {
  if (state.truncated) return;
  if (state.lines.length >= MAX_OPENING_PGN_IMPORT_LINES) {
    state.truncated = true;
    return;
  }
  if (prefix.length > MAX_OPENING_PGN_LINE_PLIES) {
    state.invalid.push({
      gameIndex,
      branchIndex: state.nextBranch++,
      prefixSans: prefix.map((p) => p.san),
      offendingSan: '',
      message: `Line exceeds ${MAX_OPENING_PGN_LINE_PLIES} plies.`,
    });
    return;
  }

  if (!node) {
    if (prefix.length === 0) return;
    emitLine(prefix, headers, gameIndex, state, undefined);
    return;
  }

  const beforeFen = prefix.length
    ? prefix[prefix.length - 1]!.move.after
    : startFen;

  // Side variations are alternatives to `node` from the same position.
  for (const variation of node.variations) {
    walkBranch(variation, startFen, prefix, headers, gameIndex, state);
    if (state.truncated) return;
  }

  const chess = new Chess(beforeFen);
  let move: Move | null = null;
  try {
    move = chess.move(node.san) as Move;
  } catch {
    move = null;
  }
  if (!move) {
    state.invalid.push({
      gameIndex,
      branchIndex: state.nextBranch++,
      prefixSans: prefix.map((p) => p.san),
      offendingSan: node.san,
      message: `Illegal or unrecognised move "${node.san}".`,
    });
    return;
  }

  const ply: WalkPly = {
    san: move.san,
    move,
    comment: node.comment,
    commentBefore: node.commentBefore,
    nags: [...node.nags],
  };
  const nextPrefix = [...prefix, ply];

  const lineEnd = parseAnyChessLineEnd(node.comment);
  if (lineEnd.present) {
    emitLine(nextPrefix, headers, gameIndex, state, lineEnd.name);
  }

  if (!node.next) {
    if (!lineEnd.present) {
      emitLine(nextPrefix, headers, gameIndex, state, undefined);
    }
    return;
  }

  walkBranch(node.next, startFen, nextPrefix, headers, gameIndex, state);
}

function emitLine(
  prefix: WalkPly[],
  headers: PgnHeaders,
  gameIndex: number,
  state: {
    lines: ExtractedOpeningLine[];
    invalid: InvalidOpeningBranch[];
    truncated: boolean;
    nextBranch: number;
  },
  lineEndName: string | undefined,
): void {
  if (state.truncated) return;
  if (state.lines.length >= MAX_OPENING_PGN_IMPORT_LINES) {
    state.truncated = true;
    return;
  }
  const branchIndex = state.nextBranch++;
  const moves = prefix.map((p) => p.move);
  const startFen = normalizeFen(moves[0]?.before ?? DEFAULT_FEN);
  const plyAnnotations: OpeningLinePlyAnnotation[] = prefix.map((p, ply) => {
    let comment = p.comment;
    if (comment && parseAnyChessLineEnd(comment).present) {
      comment = stripAnyChessLineEndDirective(comment) || undefined;
    }
    return {
      ply,
      comment,
      commentBefore: p.commentBefore,
      nags: [...p.nags],
    };
  });
  const lineHeaders = cloneHeaders(headers);
  if (lineEndName) {
    if (!lineHeaders.Opening && !lineHeaders.Variation) {
      lineHeaders.Opening = lineEndName;
    }
  }
  const pgnText = serializeLinearOpeningPgn({
    headers: lineHeaders,
    startFen,
    moves,
    plyAnnotations,
    result: headers.Result || '*',
  });
  state.lines.push({
    gameIndex,
    branchIndex,
    startFen,
    sans: moves.map((m) => m.san),
    plyAnnotations,
    headers: lineHeaders,
    pgnText,
    lineEndName,
  });
}

/**
 * Parse a (possibly multi-game) PGN and expand every valid RAV branch into a
 * distinct linear opening line with shared prefixes and annotations.
 */
export function extractOpeningLinesFromPgn(pgn: string): ExtractOpeningLinesResult {
  const text = pgn.trim();
  if (!text) {
    return { gamesDetected: 0, lines: [], invalid: [], truncated: false };
  }

  let games;
  try {
    games = parsePgn(text);
  } catch (err) {
    const message = err instanceof PgnSyntaxError ? err.message : String(err);
    return {
      gamesDetected: 0,
      lines: [],
      invalid: [],
      truncated: false,
      syntaxError: message,
    };
  }

  if (games.length > MAX_OPENING_PGN_IMPORT_GAMES) {
    return {
      gamesDetected: games.length,
      lines: [],
      invalid: [
        {
          gameIndex: 0,
          branchIndex: 0,
          prefixSans: [],
          offendingSan: '',
          message: `Too many games (${games.length}); max is ${MAX_OPENING_PGN_IMPORT_GAMES}.`,
        },
      ],
      truncated: true,
    };
  }

  const state = {
    lines: [] as ExtractedOpeningLine[],
    invalid: [] as InvalidOpeningBranch[],
    truncated: false,
    nextBranch: 0,
  };

  games.forEach((game, gameIndex) => {
    if (state.truncated) return;
    const startFen = startFenFromHeaders(game.headers);
    if (!startFen) {
      state.invalid.push({
        gameIndex,
        branchIndex: state.nextBranch++,
        prefixSans: [],
        offendingSan: '',
        message: 'Unsupported starting position (invalid FEN header).',
      });
      return;
    }
    if (!game.root) {
      // Empty movetext — skip silently (not a line).
      return;
    }
    walkBranch(game.root, startFen, [], game.headers, gameIndex, state);
  });

  return {
    gamesDetected: games.length,
    lines: state.lines,
    invalid: state.invalid,
    truncated: state.truncated,
  };
}
