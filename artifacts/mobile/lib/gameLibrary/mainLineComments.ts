/**
 * In-place editing of main-line comments inside a stored PGN.
 * Only the comment spans of the main line are touched. Headers, variations,
 * NAGs and the original layout of every other token stay as they were.
 */
import { splitSanAndGlyphs } from '../repertoire/pgnParser.ts';

type Span = { start: number; end: number; text: string };
type MainMove = { end: number; comments: Span[]; nagOpen: boolean };

const RESULTS = new Set(['1-0', '0-1', '1/2-1/2', '*']);
const HEADER_RE = /^\[(\w+)\s+"(.*)"\]$/;

/** Movetext as splitGames builds it, with the original offset of each character. */
function movetextOf(pgn: string): { text: string; offsets: number[] } | null {
  const chars: string[] = [];
  const offsets: number[] = [];
  let inMoves = false;
  let games = 0;
  let seen = false;
  let pos = 0;
  while (pos <= pgn.length) {
    let nl = pgn.indexOf('\n', pos);
    if (nl < 0) nl = pgn.length;
    const rawLine = pgn.slice(pos, nl);
    const line = rawLine.trim();
    if (line) {
      const start = pos + rawLine.indexOf(line);
      if (line.startsWith('[')) {
        if (inMoves) {
          games += 1;
          if (games > 0) return null;
        }
        if (HEADER_RE.test(line)) seen = true;
      } else {
        if (inMoves) {
          chars.push(' ');
          offsets.push(start);
        }
        inMoves = true;
        seen = true;
        for (let i = 0; i < line.length; i++) {
          chars.push(line[i]!);
          offsets.push(start + i);
        }
      }
    }
    pos = nl + 1;
  }
  return seen ? { text: chars.join(''), offsets } : null;
}

function scan(pgn: string): MainMove[] | null {
  const mapped = movetextOf(pgn);
  if (!mapped) return null;
  const { text, offsets } = mapped;
  const moves: MainMove[] = [];
  let depth = 0;
  let i = 0;
  const n = text.length;
  const at = (index: number) => offsets[index]!;
  const endAt = (index: number) => offsets[index - 1]! + 1;
  while (i < n) {
    const ch = text[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '{') {
      const end = text.indexOf('}', i);
      if (end < 0) return null;
      const last = moves[moves.length - 1];
      if (depth === 0 && last) last.nagOpen = false;
      if (depth === 0 && last) last.comments.push({ start: at(i), end: endAt(end + 1), text: text.slice(i + 1, end).trim() });
      i = end + 1;
      continue;
    }
    if (ch === ';') {
      if (depth === 0 && moves.length) moves[moves.length - 1]!.nagOpen = false;
      const end = text.indexOf('\n', i);
      i = end < 0 ? n : end + 1;
      continue;
    }
    if (ch === '(') {
      if (depth === 0 && moves.length) moves[moves.length - 1]!.nagOpen = false;
      depth++;
      i++;
      continue;
    }
    if (ch === ')') {
      depth--;
      if (depth < 0) return null;
      i++;
      continue;
    }
    if (ch === '$') {
      let j = i + 1;
      while (j < n && text[j]! >= '0' && text[j]! <= '9') j++;
      const last = moves[moves.length - 1];
      if (depth === 0 && last && j > i + 1 && last.nagOpen) last.end = endAt(j);
      i = j;
      continue;
    }
    let j = i;
    while (j < n && !/[\s(){};]/.test(text[j]!)) j++;
    const word = text.slice(i, j);
    if (depth === 0 && !RESULTS.has(word) && splitSanAndGlyphs(word).san !== '') {
      moves.push({ end: endAt(j), comments: [], nagOpen: true });
    } else if (depth === 0 && moves.length) moves[moves.length - 1]!.nagOpen = false;
    i = j;
  }
  return depth === 0 ? moves : null;
}

function joined(move: MainMove): string {
  let out = '';
  for (const c of move.comments) out = out ? `${out} ${c.text}` : c.text;
  return out.trim();
}

/** Main-line comments of a single-game PGN, or null when it cannot be read. */
export function readMainLineComments(pgn: string): string[] | null {
  return scan(pgn)?.map(joined) ?? null;
}

const wordChar = (c: string | undefined) => c !== undefined && !/[\s(){};]/.test(c);

/**
 * Removes every main-line comment. The result does not depend on which
 * comments were present, so it is stable across comment edits.
 */
export function stripMainLineComments(pgn: string): string | null {
  const moves = scan(pgn);
  if (!moves) return null;
  const spans = moves.flatMap((m) => m.comments);
  if (!spans.length) return pgn;
  let out = '';
  let cursor = 0;
  for (const span of spans) {
    let start = span.start;
    while (start > cursor && /\s/.test(pgn[start - 1]!)) start--;
    out += pgn.slice(cursor, start);
    cursor = span.end;
    const before = out[out.length - 1];
    const after = pgn[cursor];
    if (wordChar(before) && wordChar(after)) out += ' ';
  }
  return out + pgn.slice(cursor);
}

/** Text that can live inside a PGN comment. */
export function normalizeMoveComment(comment: string): string {
  return comment.replace(/[{}]/g, (c) => (c === '{' ? '(' : ')')).replace(/\s+/g, ' ').trim();
}

/**
 * Rewrites the main-line comments of `pgn`. Returns the input unchanged when
 * every comment already matches, and null when the PGN cannot be patched.
 */
export function writeMainLineComments(pgn: string, comments: readonly string[]): string | null {
  const current = readMainLineComments(pgn);
  if (!current || current.length !== comments.length) return null;
  const wanted = comments.map((c) => c.trim());
  if (current.every((c, i) => c === wanted[i])) return pgn;
  const base = stripMainLineComments(pgn);
  if (base === null) return null;
  const moves = scan(base);
  if (!moves || moves.length !== wanted.length) return null;
  let out = '';
  let cursor = 0;
  moves.forEach((move, i) => {
    out += base.slice(cursor, move.end);
    cursor = move.end;
    const text = wanted[i]!;
    if (text) out += ` {${text}}`;
  });
  out += base.slice(cursor);
  const check = readMainLineComments(out);
  if (!check || check.length !== wanted.length) return null;
  if (check.some((c, i) => c !== wanted[i]!.replace(/\s*\n\s*/g, ' '))) return null;
  return out;
}
