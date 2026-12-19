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
