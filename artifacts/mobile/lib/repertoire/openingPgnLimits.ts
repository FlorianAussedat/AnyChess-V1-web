/**
 * Safety limits for openings multivariant PGN import/export (0.0.8 PR04).
 * Tuned for phone memory while avoiding arbitrarily tiny variant caps.
 */

/** Max UTF-8 bytes accepted for one openings import payload. */
export const MAX_OPENING_PGN_IMPORT_BYTES = 4 * 1024 * 1024;

/** Max distinct games (header blocks) in one import. */
export const MAX_OPENING_PGN_IMPORT_GAMES = 500;

/**
 * Max root→leaf lines after RAV expansion.
 * Keeps memory bounded without blocking normal repertoire files.
 */
export const MAX_OPENING_PGN_IMPORT_LINES = 5000;

/** Max plies on a single extracted line. */
export const MAX_OPENING_PGN_LINE_PLIES = 400;

/** Soft warning threshold for UI progress (not a hard fail). */
export const OPENING_PGN_IMPORT_PROGRESS_THRESHOLD = 200;
