/** Safe, allowlisted diagnostics: never log raw exceptions, bodies, URLs or owner keys. */
export type CloudErrorKind =
  | 'local_size_limit'
  | 'local_quota'
  | 'local_storage'
  | 'schema_missing'
  | 'schema_revision_missing'
  | 'sync_conflict'
  | 'session_expired'
  | 'remote_permission'
  | 'remote_service'
  | 'offline'
  | 'unexpected';

/**
 * Product admission / control errors are not cloud I/O failures. cloudStep must
 * not rewrite them into opaque kinds (e.g. consumer_suspended → local_storage).
 */
const PRESERVED_LOCAL_DOMAIN_MESSAGE =
  /^(consumer_suspended|storage_busy|synthetic_only|stale_library|library_schema_invalid|library_published_backup_requires_workspace_port|library_page_required|sqlite_handle_expired|concurrent_mutation_during_export|concurrent_mutation|docs_changed_during_collect|account_changed|score_attachment_too_large|score_unavailable|cloud_op_blocked:busy|diagnoseStorage_unavailable)$/;

/** Missing PostgREST table/RPC. Used when an optional journal schema is not applied yet. */
export function isSchemaMissingError(error: unknown): boolean {
  if (error instanceof CloudOperationError) return error.kind === 'schema_missing';
  if (error instanceof Error && error.message === 'schema_missing') return true;
  return Boolean(
    error &&
      typeof error === 'object' &&
      'kind' in error &&
      (error as { kind?: unknown }).kind === 'schema_missing',
  );
}

export function isPreservedLocalDomainError(error: unknown): boolean {
  if (error instanceof CloudOperationError) return false;
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  if (!message) return false;
  if (PRESERVED_LOCAL_DOMAIN_MESSAGE.test(message)) return true;
  if (/^export_self_invalid:/.test(message)) return true;
  return false;
}

export class CloudOperationError extends Error {
  readonly kind: CloudErrorKind;
  readonly stage: string;
  readonly domain: 'local' | 'remote';
  readonly httpStatus?: number;
  readonly serverCode?: string;
  constructor(
    kind: CloudErrorKind,
    stage: string,
    domain: 'local' | 'remote',
    httpStatus?: number,
    serverCode?: string,
    options?: { cause?: unknown },
  ) {
    super(
      kind,
      options?.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = 'CloudOperationError';
    this.kind = kind;
    this.stage = stage;
    this.domain = domain;
    this.httpStatus = httpStatus;
    this.serverCode = serverCode;
  }
}
export function classifyCloudError(error: unknown, domain: 'local' | 'remote'): CloudErrorKind {
  if (error instanceof CloudOperationError) return error.kind;
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (domain === 'local') {
    if (/CursorWindow|row too big|too large|too big|SQLITE_TOOBIG/i.test(message))
      return 'local_size_limit';
    if (/SQLITE_FULL|database or disk is full|quota|disk full/i.test(message)) return 'local_quota';
    return 'local_storage';
  }
  if (message === 'sync_conflict') return 'sync_conflict';
  if (message === 'schema_missing') return 'schema_missing';
  if (message === 'session_expired') return 'session_expired';
  return /network|fetch|offline|timeout/i.test(message) ? 'offline' : 'unexpected';
}
export function reportCloudError(
  stage: string,
  domain: 'local' | 'remote',
  error: unknown,
): CloudOperationError {
  const safe =
    error instanceof CloudOperationError
      ? error
      : new CloudOperationError(
          classifyCloudError(error, domain),
          stage,
          domain,
          undefined,
          undefined,
          { cause: error },
        );
  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    console.warn('[AnyChess cloud]', {
      stage,
      domain: safe.domain,
      kind: safe.kind,
      errorType:
        error instanceof TypeError ? 'TypeError' : error instanceof Error ? 'Error' : 'Unknown',
      ...(safe.httpStatus == null ? {} : { httpStatus: safe.httpStatus }),
      ...(safe.serverCode == null ? {} : { serverCode: safe.serverCode }),
    });
  }
  return safe;
}
export async function cloudStep<T>(
  stage: string,
  domain: 'local' | 'remote',
  action: () => Promise<T>,
): Promise<T> {
  try {
    return await action();
  } catch (error) {
    // Admission / product-domain errors must surface unchanged so callers can
    // branch (workspace backup fallback, soft inventory, etc.).
    if (domain === 'local' && isPreservedLocalDomainError(error)) throw error;
    throw reportCloudError(stage, domain, error);
  }
}
