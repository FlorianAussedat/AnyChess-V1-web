/**
 * Maps the sync transport onto the proposed RPC functions.
 * The caller supplies the RPC function; this module opens no connection.
 */
import {
  SYNC_ERROR_CODES,
  SYNC_RPC,
  SyncTransportError,
  type SyncErrorCause,
  type SyncErrorCode,
  type SyncTransport,
} from './contract.ts';

export type RpcFailure = { status?: number; message?: string; code?: string; retryAfterSeconds?: number };
export type RpcCaller = (name: string, args: { p_request: unknown }) => Promise<{ data: unknown; error: RpcFailure | null }>;

/** Serialization failure, deadlock, lock timeout, cancellation and exhausted connections. */
const TRANSIENT_SQLSTATES = new Set(['40001', '40P01', '55P03', '57014', '53300', '57P01', '57P02', '57P03']);

/**
 * Only an explicit `anychess_sync:<code>` names a business cause. Generic HTTP
 * or SQL states get the broadest reading that keeps local work safe.
 */
export function syncErrorFromRpc(failure: RpcFailure): SyncTransportError {
  const message = failure.message ?? '';
  const retry = failure.retryAfterSeconds != null ? Math.ceil(failure.retryAfterSeconds * 1000) : null;
  const fail = (code: SyncErrorCode, reason?: SyncErrorCause) => new SyncTransportError(code, retry, reason);
  const named = SYNC_ERROR_CODES.find((code) => message === `anychess_sync:${code}`);
  if (named) return fail(named);
  const status = failure.status ?? 0;
  const pg = failure.code ?? '';
  if (TRANSIENT_SQLSTATES.has(pg) || pg.startsWith('08') || pg === 'PGRST000' || pg === 'PGRST001' || pg === 'PGRST002' || pg === 'PGRST003') {
    return fail('unavailable', 'server_transient');
  }
  if (status === 401 || pg === 'PGRST301' || pg === 'PGRST303') return fail('unauthenticated', 'session_expired');
  if (status === 429) return fail('rate_limited');
  if (status === 402) return fail('quota_exceeded');
  if (status === 413) return fail('batch_too_large');
  // A revoked privilege on the sync functions is how the service is cut off.
  if (pg === '42501' && /anychess_sync/.test(message)) return fail('service_disabled');
  if (status === 403 || pg === '42501') return fail('forbidden');
  if (status === 404 || pg === 'PGRST202') return fail('unsupported_protocol');
  if (status === 408 || status === 425) return fail('unavailable');
  if (status >= 400 && status < 500) return fail('invalid_request', pg.startsWith('23') ? 'permanent' : 'validation');
  if (status >= 500) return fail('unavailable', 'server_transient');
  return fail('unavailable');
}

export function createRpcSyncTransport(rpc: RpcCaller): SyncTransport {
  const call = async <R>(method: keyof SyncTransport, request: unknown): Promise<R> => {
    let response: Awaited<ReturnType<RpcCaller>>;
    try {
      response = await rpc(SYNC_RPC[method], { p_request: request });
    } catch (error) {
      if (error instanceof SyncTransportError) throw error;
      throw new SyncTransportError('unavailable', null, 'offline');
    }
    if (response.error) throw syncErrorFromRpc(response.error);
    if (!response.data || typeof response.data !== 'object') throw new SyncTransportError('unavailable', null, 'server_transient');
    return response.data as R;
  };
  return Object.fromEntries(
    (Object.keys(SYNC_RPC) as Array<keyof SyncTransport>).map((m) => [m, (r: unknown) => call(m, r)]),
  ) as unknown as SyncTransport;
}
