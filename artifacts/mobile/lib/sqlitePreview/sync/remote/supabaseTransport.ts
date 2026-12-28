/**
 * Supabase transport for the sync protocol: PostgREST RPC calls made with the
 * access token of one signed-in user. While product sync is disabled it only
 * reaches a loopback Supabase stack, or the isolated 05D.2B staging project
 * when that qualification is unlocked outside a distributed build.
 */
import type { SessionRenewal } from '../../../cloud/SupabaseCloud.ts';
import type { SessionEnsureResult } from '../../../cloud/types.ts';
import { SqlitePreviewError } from '../../errors.ts';
import {
  REMOTE_SYNC_ENABLED,
  SYNC_LIMITS,
  SYNC_RPC,
  SyncTransportError,
  UUID_PATTERN,
  utf8Length,
  type RemoteAppId,
  type SyncRequestScope,
  type SyncTransport,
} from './contract.ts';
import { createRpcSyncTransport, type RpcCaller, type RpcFailure } from './rpcTransport.ts';
import { collect, nowMs } from './metrics.ts';
import { InvalidSyncResponse } from './validate.ts';

/** The part of SupabaseCloudAuth this transport relies on. */
export interface SupabaseSyncAuth {
  ensureAccessToken(): Promise<SessionEnsureResult>;
  refreshSession(): Promise<boolean>;
  /** Preferred over refreshSession: it tells an outage from a refusal. */
  renewSession?(): Promise<SessionRenewal>;
  renewalLimit?(): Pick<SessionRenewal, 'retryAfter' | 'observedAt'> | null;
  getUser(): Promise<{ id: string } | null>;
}

export type SupabaseSyncExchange = {
  rpc: string;
  status: number;
  requestBytes: number;
  /** Body bytes received, including those of an interrupted response. */
  responseBytes: number;
  durationMs: number;
  /** Bytes handed to the decoder and accepted as JSON. */
  processedBytes?: number;
  outcome?: 'complete' | 'partial' | 'failed' | 'too_large' | 'decode_error';
  decodeMs?: number;
};

export type SupabaseSyncTransportOptions = {
  url: string;
  /** Publishable or anon key. Privileged keys are refused. */
  apiKey: string;
  auth: SupabaseSyncAuth;
  /** The only account this transport serves. */
  userId: string;
  appId: RemoteAppId;
  timeoutMs?: number;
  fetch?: typeof fetch;
  observe?: (exchange: SupabaseSyncExchange) => void;
  harness?: boolean;
  /**
   * Explicit 05D.2B qualification destination. Product builds never pass this.
   * The process must also set ANYCHESS_REMOTE_SYNC_STAGING=1.
   */
  staging?: StagingSyncAuthorization;
  now?: () => number;
};

/** Isolated staging project reserved for lot 05D.2B. */
export const STAGING_SYNC_PROJECT_REF = 'ovpjzkkqoecqrrvxpygf';
export const STAGING_SYNC_ORIGIN = `https://${STAGING_SYNC_PROJECT_REF}.supabase.co`;
/** Hosted projects that this transport must never contact. */
export const FORBIDDEN_SYNC_PROJECT_REFS = ['zqfxnzwtptepulmgpxhb', 'ennjmfxmjqkxqmjazqqy'] as const;

export type StagingSyncAuthorization = {
  kind: 'staging-qualification';
  projectRef: typeof STAGING_SYNC_PROJECT_REF;
};

export const SUPABASE_SYNC_LIMITS = {
  timeoutMs: 30_000,
  /** One operation of the largest payload, fully escaped, plus its envelope. */
  requestBytes: Math.max(SYNC_LIMITS.requestBytes, SYNC_LIMITS.payloadBytes * 6) + 64 * 1024,
  pageBytes: SYNC_LIMITS.responseBytes,
  resultBytes: SYNC_LIMITS.resultBytes,
  smallBytes: 64 * 1024,
} as const;

const METHODS = new Map(Object.entries(SYNC_RPC).map(([method, name]) => [name, method as keyof SyncTransport]));

function responseLimit(method: keyof SyncTransport, scope: { maxBytes?: unknown }): number {
  if (method === 'push' || method === 'lookup') return SUPABASE_SYNC_LIMITS.resultBytes;
  if (method === 'pull' || method === 'snapshot' || method === 'content') {
    const asked = scope.maxBytes;
    return typeof asked === 'number' && asked >= SYNC_LIMITS.minResponseBytes && asked < SUPABASE_SYNC_LIMITS.pageBytes ? asked : SUPABASE_SYNC_LIMITS.pageBytes;
  }
  return SUPABASE_SYNC_LIMITS.smallBytes;
}

function decodeSegment(segment: string): Record<string, unknown> | null {
  try {
    const padded = segment.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (segment.length % 4)) % 4);
    const binary = atob(padded);
    const parsed: unknown = JSON.parse(binary);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function claims(token: string) {
  const parts = token.split('.');
  return parts.length === 3 ? decodeSegment(parts[1]!) : null;
}

/** Accepts only http(s) origins on the loopback interface. */
export function loopbackOrigin(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SqlitePreviewError('sqlitepreview_remote_sync_endpoint');
  }
  const loopback = url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (!loopback || (url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new SqlitePreviewError('sqlitepreview_remote_sync_endpoint');
  }
  return url.origin;
}

function projectRefOf(hostname: string): string | null {
  const hosted = hostname.match(/^([a-z0-9]+)\.supabase\.co$/);
  return hosted ? hosted[1]! : null;
}

function stagingUnlocked(): boolean {
  return process.env.ANYCHESS_REMOTE_SYNC_STAGING === '1';
}

/** Loopback stays available. Staging requires an explicit qualification lock. */
export function resolveSyncOrigin(raw: string, staging?: StagingSyncAuthorization): string {
  try {
    return loopbackOrigin(raw);
  } catch (error) {
    if (!(error instanceof SqlitePreviewError) || error.message !== 'sqlitepreview_remote_sync_endpoint') throw error;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SqlitePreviewError('sqlitepreview_remote_sync_endpoint');
  }
  const ref = projectRefOf(url.hostname);
  if (ref && (FORBIDDEN_SYNC_PROJECT_REFS as readonly string[]).includes(ref)) {
    throw new SqlitePreviewError('sqlitepreview_remote_sync_endpoint');
  }
  if (
    !staging || staging.kind !== 'staging-qualification' || staging.projectRef !== STAGING_SYNC_PROJECT_REF ||
    !stagingUnlocked() || url.protocol !== 'https:' || url.hostname !== `${STAGING_SYNC_PROJECT_REF}.supabase.co` ||
    url.username || url.password || url.pathname !== '/' || url.search || url.hash
  ) {
    throw new SqlitePreviewError('sqlitepreview_remote_sync_endpoint');
  }
  return url.origin;
}

function assertPublicKey(key: string) {
  if (key.startsWith('sb_publishable_')) return;
  if (claims(key)?.role === 'anon') return;
  throw new SqlitePreviewError('sqlitepreview_remote_sync_key');
}

const HTTP_DATE = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/** Retry-After in seconds (RFC 9110): delay-seconds or an IMF-fixdate. Anything else is ignored. */
export function parseRetryAfter(value: string | null | undefined, now: number): number | undefined {
  const text = value?.trim();
  if (!text) return undefined;
  if (/^\d{1,10}$/.test(text)) return Number(text);
  if (!HTTP_DATE.test(text)) return undefined;
  const date = Date.parse(text);
  return Number.isFinite(date) ? Math.max(0, Math.ceil((date - now) / 1000)) : undefined;
}

class TooLarge extends InvalidSyncResponse {
  constructor() {
    super('response_too_large');
  }
}

type Reading = { bytes: number; decodeMs: number };

/**
 * Reads a body incrementally and stops at `limit` decoded bytes. The count is
 * taken after any transfer decompression, so a compressed body cannot exceed it.
 */
async function readBody(response: Response, limit: number, reading: Reading): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > limit) {
    await response.body?.cancel?.().catch(() => undefined);
    throw new TooLarge();
  }
  const reader = response.body?.getReader?.();
  if (!reader) {
    // Without a stream the size can only be bounded by a declared length.
    if (!response.headers.has('content-length') || response.headers.get('content-encoding')) {
      if (response.status === 204 || response.body === null) return '';
      throw new InvalidSyncResponse('response_unbounded');
    }
    const t0 = nowMs();
    const text = await response.text();
    reading.bytes = utf8Length(text);
    reading.decodeMs += nowMs() - t0;
    if (reading.bytes > limit) throw new TooLarge();
    return text;
  }
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const parts: string[] = [];
  const decode = (chunk?: Uint8Array) => {
    const t0 = nowMs();
    try {
      parts.push(chunk ? decoder.decode(chunk, { stream: true }) : decoder.decode());
    } catch {
      throw new InvalidSyncResponse('response_encoding');
    } finally {
      reading.decodeMs += nowMs() - t0;
    }
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      reading.bytes += value.byteLength;
      if (reading.bytes > limit) throw new TooLarge();
      decode(value);
    }
    decode();
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }
  return parts.join('');
}

export function createSupabaseSyncTransport(options: SupabaseSyncTransportOptions): SyncTransport {
  if (!REMOTE_SYNC_ENABLED && options.harness !== true) throw new SqlitePreviewError('sqlitepreview_remote_sync_disabled');
  const origin = resolveSyncOrigin(options.url, options.staging);
  assertPublicKey(options.apiKey);
  const { auth, userId, appId } = options;
  if (!UUID_PATTERN.test(userId)) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
  if (appId !== 'preview' && appId !== 'dev') throw new SyncTransportError('unsupported_app');
  // React Native's global fetch buffers whole bodies; expo/fetch exposes a stream.
  const native = typeof navigator !== 'undefined' && navigator.product === 'ReactNative';
  const send: typeof fetch = options.fetch ?? (native
    ? async (input, init) => (await import('expo/fetch')).fetch(input as string, init as never) as unknown as Response
    : (input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? SUPABASE_SYNC_LIMITS.timeoutMs;

  const now = options.now ?? Date.now;
  const delayOf = (header: string | null, at: number) => {
    const seconds = parseRetryAfter(header, at);
    return seconds === undefined ? null : Math.max(0, at + seconds * 1000 - now());
  };
  const limitedError = (header: string | null, at: number) => new SyncTransportError('rate_limited', delayOf(header, at), 'refresh_unavailable');

  const token = async (): Promise<string> => {
    let session: SessionEnsureResult;
    try {
      session = await auth.ensureAccessToken();
    } catch {
      throw new SyncTransportError('unavailable', null, 'refresh_unavailable');
    }
    if (session.status === 'absent') {
      const user = await auth.getUser();
      if (user && user.id !== userId) throw new SyncTransportError('owner_mismatch');
    }
    if (session.status === 'offline') throw new SyncTransportError('unavailable', null, 'offline');
    if (session.status === 'unavailable') {
      const limited = auth.renewalLimit?.();
      if (limited) throw limitedError(limited.retryAfter, limited.observedAt);
      throw new SyncTransportError('unavailable', null, 'refresh_unavailable');
    }
    if (session.status === 'expired') throw new SyncTransportError('unauthenticated', null, 'auth_refused');
    if (session.status !== 'ready') throw new SyncTransportError('unauthenticated', null, 'session_expired');
    if (session.userId !== userId) throw new SyncTransportError('owner_mismatch');
    const body = claims(session.token);
    if (!body || body.role !== 'authenticated') throw new SyncTransportError('unauthenticated');
    if (body.sub !== userId) throw new SyncTransportError('owner_mismatch');
    return session.token;
  };

  const stillSignedIn = async () => {
    const user = await auth.getUser();
    if (!user) throw new SyncTransportError('unauthenticated');
    if (user.id !== userId) throw new SyncTransportError('owner_mismatch');
  };

  const renew = async () => {
    if (!auth.renewSession) {
      let ok = false;
      try { ok = await auth.refreshSession(); } catch { throw new SyncTransportError('unavailable', null, 'refresh_unavailable'); }
      await stillSignedIn();
      if (!ok) throw new SyncTransportError('unauthenticated', null, 'auth_refused');
      return;
    }
    let renewal: SessionRenewal;
    try {
      renewal = await auth.renewSession();
    } catch {
      await stillSignedIn();
      throw new SyncTransportError('unavailable', null, 'refresh_unavailable');
    }
    const user = await auth.getUser();
    if (user && user.id !== userId) throw new SyncTransportError('owner_mismatch');
    if (renewal.outcome === 'renewed') return;
    if (renewal.outcome === 'refused') throw new SyncTransportError('unauthenticated', null, 'auth_refused');
    if (renewal.outcome === 'offline') throw new SyncTransportError('unavailable', null, 'offline');
    if (renewal.rateLimited) throw limitedError(renewal.retryAfter, renewal.observedAt);
    throw new SyncTransportError('unavailable', delayOf(renewal.retryAfter, renewal.observedAt), 'refresh_unavailable');
  };

  type Exchange = { status: number; retry: number | undefined; text: string; report: (o: SupabaseSyncExchange['outcome'], processed: number, decode: number) => void };

  const exchange = async (name: string, body: string, requestBytes: number, bearer: string, limit: number): Promise<Exchange> => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = nowMs();
    const reading: Reading = { bytes: 0, decodeMs: 0 };
    let status = 0;
    const report: Exchange['report'] = (outcome, processedBytes, decode) =>
      collect(options.observe, () => ({
        rpc: name, status, requestBytes, responseBytes: reading.bytes, durationMs: Math.round(nowMs() - started),
        processedBytes, outcome, decodeMs: reading.decodeMs + decode,
      }));
    const work = (async () => {
      const response = await send(`${origin}/rest/v1/rpc/${name}`, {
        method: 'POST',
        redirect: 'error',
        headers: { apikey: options.apiKey, Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body,
        signal: controller.signal,
      });
      status = response.status;
      const retry = parseRetryAfter(response.headers.get('retry-after'), now());
      let text = '';
      try {
        text = await readBody(response, response.ok ? limit : SUPABASE_SYNC_LIMITS.smallBytes, reading);
      } catch (error) {
        // The status of a refusal is enough when its body cannot be read.
        if (response.ok || !(error instanceof InvalidSyncResponse)) throw error;
      }
      return { status, retry, text, report };
    })();
    try {
      return await Promise.race([
        work,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new SyncTransportError('unavailable'));
          }, timeoutMs);
        }),
      ]);
    } catch (error) {
      controller.abort();
      work.catch(() => undefined);
      report(error instanceof TooLarge ? 'too_large' : error instanceof InvalidSyncResponse ? 'decode_error' : reading.bytes > 0 ? 'partial' : 'failed', 0, 0);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };

  const rpc: RpcCaller = async (name, args) => {
    const method = METHODS.get(name);
    if (!method) throw new SyncTransportError('unsupported_protocol');
    const scope = args.p_request as SyncRequestScope & { maxBytes?: unknown };
    if (scope.expectedUserId !== userId) throw new SyncTransportError('owner_mismatch');
    if (scope.appId !== appId) throw new SyncTransportError('unsupported_app');
    const body = JSON.stringify(args);
    const requestBytes = utf8Length(body);
    if (requestBytes > SUPABASE_SYNC_LIMITS.requestBytes) throw new SyncTransportError('batch_too_large');
    const limit = responseLimit(method, scope);

    let bearer = await token();
    let result = await exchange(name, body, requestBytes, bearer, limit);
    try {
      await stillSignedIn();
    } catch (error) {
      result.report('complete', 0, 0);
      throw error;
    }
    if (result.status === 401) {
      // PostgREST refuses the token before running the function, so one retry is safe.
      result.report('complete', 0, 0);
      await renew();
      bearer = await token();
      result = await exchange(name, body, requestBytes, bearer, limit);
      try {
        await stillSignedIn();
      } catch (error) {
        result.report('complete', 0, 0);
        throw error;
      }
      if (result.status === 401) {
        result.report('complete', 0, 0);
        throw new SyncTransportError('unauthenticated', null, 'auth_refused');
      }
    }

    let parsed: unknown = null;
    const success = result.status >= 200 && result.status < 300;
    const t0 = nowMs();
    try {
      parsed = JSON.parse(result.text);
    } catch {
      if (success) {
        result.report('decode_error', 0, nowMs() - t0);
        throw new InvalidSyncResponse('response_json');
      }
    }
    result.report('complete', utf8Length(result.text), nowMs() - t0);
    if (success) return { data: parsed, error: null };
    const failure = (parsed && typeof parsed === 'object' ? parsed : {}) as { message?: unknown; code?: unknown };
    const error: RpcFailure = {
      status: result.status,
      message: typeof failure.message === 'string' ? failure.message : undefined,
      code: typeof failure.code === 'string' ? failure.code : undefined,
      retryAfterSeconds: result.retry,
    };
    return { data: null, error };
  };

  return createRpcSyncTransport(rpc);
}
