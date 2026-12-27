/**
 * Maps the sync transport onto the proposed RPC functions.
 * The caller supplies the RPC function; this module opens no connection.
 */
import {
  SYNC_ERROR_CODES,
  SYNC_RPC,
  SyncTransportError,
  type SyncErrorCode,
  type SyncTransport,
} from './contract.ts';

export type RpcFailure = { status?: number; message?: string; code?: string; retryAfterSeconds?: number };
export type RpcCaller = (name: string, args: { p_request: unknown }) => Promise<{ data: unknown; error: RpcFailure | null }>;

/** Serialization failure, deadlock, lock timeout and cancellation. The same request may succeed later. */
const TRANSIENT_SQLSTATES = new Set(['40001', '40P01', '55P03', '57014', '53300']);

export function syncErrorFromRpc(failure: RpcFailure): SyncTransportError {
  const message = failure.message ?? '';
  const named = SYNC_ERROR_CODES.find((code) => message === `anychess_sync:${code}`);
  if (named) return new SyncTransportError(named);
  const status = failure.status ?? 0;
  let code: SyncErrorCode = 'unavailable';
  if (failure.code && TRANSIENT_SQLSTATES.has(failure.code)) return new SyncTransportError('unavailable');
  // 23503: the token outlived its deleted account.
  if (status === 401 || failure.code === 'PGRST301' || failure.code === 'PGRST303' || failure.code === '23503') code = 'unauthenticated';
  else if (status === 429) code = 'rate_limited';
  else if (status === 402) code = 'quota_exceeded';
  else if (status === 413) code = 'batch_too_large';
  else if (status === 403 || failure.code === '42501') code = 'owner_mismatch';
  else if (status === 404 || failure.code === 'PGRST202') code = 'unsupported_protocol';
  else if (status >= 400 && status < 500 && status !== 408) code = 'invalid_request';
  const retry = failure.retryAfterSeconds != null ? failure.retryAfterSeconds * 1000 : null;
  return new SyncTransportError(code, retry);
}

export function createRpcSyncTransport(rpc: RpcCaller): SyncTransport {
  const call = async <R>(method: keyof SyncTransport, request: unknown): Promise<R> => {
    let response: Awaited<ReturnType<RpcCaller>>;
    try {
      response = await rpc(SYNC_RPC[method], { p_request: request });
    } catch (error) {
      if (error instanceof SyncTransportError) throw error;
      throw new SyncTransportError('unavailable');
    }
    if (response.error) throw syncErrorFromRpc(response.error);
    if (!response.data || typeof response.data !== 'object') throw new SyncTransportError('unavailable');
    return response.data as R;
  };
  return {
    open: (r) => call('open', r),
    push: (r) => call('push', r),
    lookup: (r) => call('lookup', r),
    pull: (r) => call('pull', r),
    snapshot: (r) => call('snapshot', r),
    completeReconcile: (r) => call('completeReconcile', r),
  };
}
