export class SqlitePreviewError extends Error {
  readonly code: string;
  readonly protectedMode: boolean;

  constructor(code: string, protectedMode = true) {
    super(code);
    this.name = 'SqlitePreviewError';
    this.code = code;
    this.protectedMode = protectedMode;
  }
}

export function sqlitePreviewCode(error: unknown): string {
  if (error instanceof SqlitePreviewError) return error.code;
  if (error instanceof Error && error.message) return error.message;
  return 'sqlitepreview_unexpected';
}

/** Session retirement is expected when a screen closes after its owner changed. */
export function isSqlitePreviewSessionRetired(error: unknown): boolean {
  return sqlitePreviewCode(error) === 'sqlitepreview_stale_session';
}

const INPUT_CODES = new Set([
  'sqlitepreview_folder_empty',
  'sqlitepreview_folder_missing',
  'sqlitepreview_folder_reserved',
  'sqlitepreview_folder_has_children',
  'sqlitepreview_game_name_empty',
  'sqlitepreview_game_missing',
  'sqlitepreview_move_destination_required',
  'sqlitepreview_opening_empty',
]);

/** User input errors stay recoverable. Storage integrity errors stay protected. */
export function sqlitePreviewFailureKind(error: unknown): 'input' | 'integrity' {
  if (error instanceof SqlitePreviewError && !error.protectedMode) return 'input';
  const code = sqlitePreviewCode(error);
  return INPUT_CODES.has(code) ? 'input' : 'integrity';
}
