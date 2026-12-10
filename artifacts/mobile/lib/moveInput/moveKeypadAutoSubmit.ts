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

/** Buffer readiness for the keypad — never uses the expected pedagogical move. */
export type MoveKeypadBufferReadiness =
  | 'incomplete'
  | 'needs-promotion'
  | 'ready';

/**
 * Classify the buffer for UI: incomplete typing, promotion picker, or submit.
 * Promotion is detected before legal-move gating so the picker can open.
 */
export function classifyMoveKeypadBuffer(
  buffer: string,
  fen: string | undefined,
  notation: ChessNotation = 'fr',
  options: MoveKeypadAutoSubmitOptions = {},
): MoveKeypadBufferReadiness {
  const segment = normalizeMoveKeypadBuffer(lastMoveKeypadSegment(buffer));
  if (!segment) return 'incomplete';

  const atomicCastle =
    options.insertedToken === 'O-O' || options.insertedToken === 'O-O-O';

  if (isMoveKeypadCastleTypingPrefix(segment) && !atomicCastle) {
    return 'incomplete';
  }

  if (!isCompleteMoveKeypadBuffer(buffer, notation)) {
    return 'incomplete';
  }

  if (fen && keypadBufferNeedsPromotion(buffer, fen, notation)) {
    return 'needs-promotion';
  }

  if (!fen) {
    return 'ready';
  }

  try {
    const game = new Chess(fen);
    const parsed = parseChessVoice(segment, game, {
      mode: 'any',
      chessNotation: notation,
      strict: true,
    });
    return parsed.type === 'move' ? 'ready' : 'incomplete';
  } catch {
    return 'incomplete';
  }
}

/**
 * True when the buffer may fire keypad auto-submit for `fen`.
 * When `fen` is omitted, only structural rules apply (tests / no position).
 * Promotion-needed buffers return false — callers must open the picker via
 * `classifyMoveKeypadBuffer` / `keypadBufferNeedsPromotion`.
 */
export function moveKeypadReadyToAutoSubmit(
  buffer: string,
  fen: string | undefined,
  notation: ChessNotation = 'fr',
  options: MoveKeypadAutoSubmitOptions = {},
): boolean {
  return classifyMoveKeypadBuffer(buffer, fen, notation, options) === 'ready';
}