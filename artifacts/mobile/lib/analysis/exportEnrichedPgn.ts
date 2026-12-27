import { splitGames, tokenize } from '../repertoire/pgnParser.ts';
/**
 * Serialize a ReaderGame tree to PGN and optionally enrich with evals.
 * Tree-based — never regex-match SAN across variations.
 */
import type { GameNodeAnalysis } from './types.ts';
import { uciToSan } from './uciToSan.ts';
import type { ReaderGame, ReaderNode } from '@/lib/gameReader';

function escapeHeader(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** The parser keeps header values in their escaped PGN form. */
function headerText(value: string, raw: string | undefined): string {
  if (raw !== undefined && (value === raw || value === raw.trim())) return value;
  return escapeHeader(value);
}

const GLYPH_NAGS: Record<string, string> = { '!': '$1', '?': '$2', '!!': '$3', '??': '$4', '!?': '$5', '?!': '$6' };

/** NAGs are stored as `$n`. Bare numbers and glyphs are accepted. */
export function formatPgnNag(nag: string): string | null {
  const value = nag.trim();
  if (GLYPH_NAGS[value]) return GLYPH_NAGS[value]!;
  if (!value) return null;
  return `$${value.replace(/^\$+/, '')}`;
}

function movetextResult(raw: string): string | undefined {
  try {
    const text = splitGames(raw)[0]?.movetext ?? '';
    const tokens = tokenize(text);
    let depth = 0;
    let found: string | undefined;
    for (const t of tokens) {
      if (t.t === 'open') depth++;
      else if (t.t === 'close') depth--;
      else if (depth === 0 && t.t === 'symbol' && ['1-0', '0-1', '1/2-1/2', '*'].includes(t.v)) found = t.v;
    }
    return found;
  } catch {
    return undefined;
  }
}

function resultOf(game: ReaderGame): string {
  return game.headers.result ?? game.result ?? movetextResult(game.rawPgn ?? game.source?.rawPgn ?? '') ?? '*';
}

function evalComment(node: GameNodeAnalysis): string | null {
  // Standard-ish [%eval …] — mates as #N / #-N. A missing score is omitted.
  if (node.mate != null && node.mate !== 0) {
    return `[%eval #${node.mate}]`;
  }
  if (node.terminalOutcome === 'white') return '[%eval #1]';
  if (node.terminalOutcome === 'black') return '[%eval #-1]';
  if (node.terminalOutcome === 'draw') return '[%eval 0.00]';
  if (node.evaluation == null || !Number.isFinite(node.evaluation)) return null;
  const pawns = (node.evaluation / 100).toFixed(2);
  return `[%eval ${pawns}]`;
}

function commentForNode(
  game: ReaderGame,
  node: ReaderNode,
  analysisAfter: GameNodeAnalysis | undefined,
  analysisBefore: GameNodeAnalysis | undefined,
  includeEvals: boolean,
  includeBest: boolean,
): string | null {
  let original = node.comment ?? '';
  // Replace only annotations for which a new value exists; preserve authored content otherwise.
  if (includeEvals && analysisAfter)
    original = original.replace(/\[%eval\s+[^\]]+\]/g, '').trim();
  if (includeBest && analysisBefore?.bestMove)
    original = original.replace(/\bBest:\s+\S+/g, '').trim();
  const parts: string[] = [];
  if (original) parts.push(original);
  if (includeEvals && analysisAfter) {
    const evalText = evalComment(analysisAfter);
    if (evalText) parts.push(evalText);
  }
  if (includeBest && analysisBefore?.bestMove) {
    // Best is from the position BEFORE this move (parent / start analysis).
    const san = uciToSan(node.fenBefore, analysisBefore.bestMove);
    if (san) parts.push(`Best: ${san}`);
  }
  if (parts.length === 0) return null;
  return parts.join(' ');
}

function writeNode(
  game: ReaderGame,
  nodeId: string,
  opts: {
    nodes: Record<string, GameNodeAnalysis>;
    includeEvals: boolean;
    includeBest: boolean;
    forceNumber: boolean;
  },
  /** Sibling alternatives to THIS move (written after SAN, before children). */
  siblingVariationIds: string[] = [],
): string {
  const node = game.nodesById[nodeId];
  if (!node) return '';
  const analysisAfter = opts.nodes[nodeId];
  const analysisBefore = node.parentId
    ? opts.nodes[node.parentId]
    : opts.nodes[`${game.id}::start`];
  const bits: string[] = [];

  if (node.commentBefore) bits.push(`{ ${node.commentBefore} }`);
  if (node.color === 'white' || opts.forceNumber) {
    bits.push(
      node.color === 'white' ? `${node.moveNumber}.` : `${node.moveNumber}...`,
    );
  }
  // Keep +/# attached to SAN — never split.
  bits.push(node.san);

  for (const nag of node.nags ?? []) {
    const formatted = formatPgnNag(nag);
    if (formatted) bits.push(formatted);
  }

  const comment = commentForNode(
    game,
    node,
    analysisAfter,
    analysisBefore,
    opts.includeEvals,
    opts.includeBest,
  );
  if (comment) bits.push(`{ ${comment} }`);

  // PGN convention: variations come AFTER the move they replace, before
  // deeper continuation — e.g. `3. Bb5 a6 (3... Nf6) 4. Ba4`.
  for (const sibId of siblingVariationIds) {
    const varText = writeLine(game, sibId, {
      ...opts,
      forceNumber: true,
    });
    if (varText.trim()) bits.push(`( ${varText.trim()} )`);
  }

  const children = node.childIds;
  if (children[0]) {
    const mainId = children[0]!;
    const sideIds = children.slice(1);
    const cont = writeNode(
      game,
      mainId,
      { ...opts, forceNumber: false },
      sideIds,
    );
    if (cont) bits.push(cont);
  }

  return bits.join(' ');
}

function writeLine(
  game: ReaderGame,
  startId: string,
  opts: {
    nodes: Record<string, GameNodeAnalysis>;
    includeEvals: boolean;
    includeBest: boolean;
    forceNumber: boolean;
  },
): string {
  return writeNode(game, startId, opts, []);
}

function headersBlock(game: ReaderGame, keepAll = false): string {
  const h = game.headers;
  const tags: Array<[string, string]> = [];
  let rawHeaders: Record<string, string> = {};
  try {
    rawHeaders =
      splitGames(game.rawPgn ?? game.source?.rawPgn ?? '')[0]?.headers ?? {};
  } catch {
    /* The navigable tree remains exportable. */
  }
  const rawTags = new Map(Object.entries(rawHeaders));
  rawTags.delete('SetUp');
  rawTags.delete('FEN');
  const push = (key: string, value: string | undefined) => {
    if (value != null && value !== '') {
      tags.push([key, headerText(value, rawHeaders[key])]);
      rawTags.delete(key);
    }
  };
  push('Event', h.event ?? 'AnyChess');
  push('Site', h.site ?? 'AnyChess');
  push('Date', h.date ?? '????.??.??');
  push('White', h.white ?? 'White');
  push('Black', h.black ?? 'Black');
  push('Result', resultOf(game));
  push('Opening', h.opening);
  push('ECO', h.eco);
  if (keepAll) {
    push('Round', h.round);
    push('WhiteElo', h.whiteElo);
    push('BlackElo', h.blackElo);
    push('TimeControl', h.timeControl);
    push('Variation', h.variation);
  }
  const nonStandardStart =
    game.initialFen &&
    game.initialFen !==
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  if (nonStandardStart) {
    push('SetUp', '1');
    push('FEN', game.initialFen);
  }

  for (const [k, v] of rawTags) tags.push([k, v]);
  return tags.map(([k, v]) => `[${k} "${v}"]`).join('\n');
}

const KNOWN_HEADERS: Array<[string, keyof ReaderGame['headers']]> = [
  ['Event', 'event'], ['Site', 'site'], ['Date', 'date'], ['Round', 'round'], ['White', 'white'], ['Black', 'black'],
  ['Result', 'result'], ['WhiteElo', 'whiteElo'], ['BlackElo', 'blackElo'], ['TimeControl', 'timeControl'],
  ['ECO', 'eco'], ['Opening', 'opening'], ['Variation', 'variation'],
];

/** Keeps the stored header block and only rewrites the headers the reader changed. */
function preservedHeadersBlock(game: ReaderGame): string {
  let rawHeaders: Record<string, string> = {};
  try {
    rawHeaders = splitGames(game.rawPgn ?? game.source?.rawPgn ?? '')[0]?.headers ?? {};
  } catch {
    /* Fall back to the reader headers. */
  }
  const tags = new Map(Object.entries(rawHeaders));
  for (const [key, field] of KNOWN_HEADERS) {
    const value = game.headers[field];
    const raw = rawHeaders[key];
    if (value != null && value !== '') tags.set(key, headerText(value, raw));
    else if (raw !== undefined && raw.trim() && raw.trim() !== '?') tags.delete(key);
  }
  if (game.initialFen && game.initialFen !== 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1') {
    if (rawHeaders.FEN?.trim() !== game.initialFen) {
      tags.set('SetUp', '1');
      tags.set('FEN', game.initialFen);
    }
  } else if (rawHeaders.FEN !== undefined && rawHeaders.FEN.trim() !== game.initialFen) {
    tags.delete('SetUp');
    tags.delete('FEN');
  }
  return [...tags].map(([k, v]) => `[${k} "${v}"]`).join('\n');
}

export type SerializeReaderPgnOptions = {
  includeEvals?: boolean;
  includeBest?: boolean;
  /** Analysis keyed by nodeId (must match this game's tree). */
  nodes?: Record<string, GameNodeAnalysis>;
  /** Also write the secondary headers held by the reader. */
  keepAllHeaders?: boolean;
  /** Keeps the original header block of the stored PGN. */
  preserveHeaders?: boolean;
};

/** Full PGN from the reader tree (main line + nested variations). */
export function serializeReaderGamePgn(
  game: ReaderGame,
  options: SerializeReaderPgnOptions = {},
): string {
  const includeEvals = Boolean(options.includeEvals);
  const includeBest = Boolean(options.includeBest);
  const nodes = options.nodes ?? {};
  const parts: string[] = [];
  if (game.rootIds[0])
    parts.push(
      writeNode(
        game,
        game.rootIds[0],
        {
          nodes,
          includeEvals,
          includeBest,
          forceNumber: true,
        },
        game.rootIds.slice(1),
      ),
    );
  const result = resultOf(game);
  const movetext = `${parts.join(' ').replace(/\s+/g, ' ').trim()} ${result}`;
  const headers = options.preserveHeaders ? preservedHeadersBlock(game) : headersBlock(game, options.keepAllHeaders);
  return `${headers}\n\n${movetext}\n`;
}

/**
 * Enrich export — tree serialization with optional evals.
 * Preserves comments/variations; replaces generated tags only when a fresh value exists.
 */
export function exportEnrichedPgn(options: {
  game: ReaderGame;
  nodes?: Record<string, GameNodeAnalysis>;
  includeEvals?: boolean;
  includeBest?: boolean;
  /** @deprecated Prefer `game`. Kept for older call sites. */
  rawPgn?: string;
  mainLineNodeIds?: string[];
  fenBeforeByNodeId?: Record<string, string>;
}): string {
  if (options.game) {
    return serializeReaderGamePgn(options.game, {
      includeEvals: options.includeEvals ?? true,
      includeBest: options.includeBest ?? true,
      nodes: options.nodes ?? {},
    });
  }
  // Legacy fallback: return raw unchanged when no game tree.
  return options.rawPgn ?? '';
}
