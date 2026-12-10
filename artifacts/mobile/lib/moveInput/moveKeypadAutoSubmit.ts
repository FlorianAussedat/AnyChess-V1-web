/**
 * Position-aware auto-submit gate for the chess move keypad.
 * Form-complete notation is necessary but not sufficient: the buffer must
 * resolve to exactly one legal move in the current FEN (strict parse, no fuzzy).
 */
import { Chess } from 'chess.js';
import type { ChessNotation } from '../preferences/types.ts';
import { parseChessVoice } from '../voice/parseChessVoice.ts';
import {
  isCompleteMoveKeypadBuffer,
  lastMoveKeypadSegment,
  normalizeMoveKeypadBuffer,
  type MoveKeypadInsertToken,
} from './chessMoveKeypad.ts';
import { keypadBufferNeedsPromotion } from './keypadPromotion.ts';

const CASTLE_QUEENSIDE = 'O-O-O';
const CASTLE_KINGSIDE = 'O-O';

/** Strict prefix while typing O-O-O in the text field (not an atomic keypad castle). */
export function isMoveKeypadCastleTypingPrefix(segment: string): boolean {
  const s = normalizeMoveKeypadBuffer(segment);
  if (!s || s === CASTLE_QUEENSIDE) return false;
  // O-O is both kingside SAN and a prefix of O-O-O while typing in the field.
  if (s === CASTLE_KINGSIDE) return true;
  return CASTLE_QUEENSIDE.startsWith(s);
}

export type MoveKeypadAutoSubmitOptions = {
  /** Token inserted on this step — atomic O-O / O-O-O keys are intentional. */
  insertedToken?: MoveKeypadInsertToken;
};

/**
 * True when the buffer may fire keypad auto-submit for `fen`.
 * When `fen` is omitted, only structural rules apply (tests / no position).
 */
export function moveKeypadReadyToAutoSubmit(
  buffer: string,
  fen: string | undefined,
  notation: ChessNotation = 'fr',
  options: MoveKeypadAutoSubmitOptions = {},
): boolean {
  const segment = normalizeMoveKeypadBuffer(lastMoveKeypadSegment(buffer));
  if (!segment) return false;

  const atomicCastle =
    options.insertedToken === 'O-O' || options.insertedToken === 'O-O-O';

  if (isMoveKeypadCastleTypingPrefix(segment) && !atomicCastle) {
    return false;
  }

  if (!isCompleteMoveKeypadBuffer(buffer, notation)) {
    return false;
  }

  if (fen && keypadBufferNeedsPromotion(buffer, fen, notation)) {
    return false;
  }

  if (!fen) {
    return true;
  }

  try {
    const game = new Chess(fen);
    const parsed = parseChessVoice(segment, game, {
      mode: 'any',
      chessNotation: notation,
      strict: true,
    });
    return parsed.type === 'move';
  } catch {
    return false;
  }
}