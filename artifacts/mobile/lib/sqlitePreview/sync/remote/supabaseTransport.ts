/**
 * Supabase transport for the sync protocol: PostgREST RPC calls made with the
 * access token of one signed-in user. While product sync is disabled it only
 * reaches a loopback Supabase stack.
 */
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
import { InvalidSyncResponse } from './validate.ts';

/** The part of SupabaseCloudAuth this transport relies on. */
export interface SupabaseSyncAuth {
  ensureAccessToken(): Promise<SessionEnsureResult>;
  refreshSession(): Promise<boolean>;
  getUser(): Promise<{ id: string } | null>;
}

export type SupabaseSyncExchange = {
  rpc: string;
  status: number;
  requestBytes: number;
  responseBytes: number;
  durationMs: number;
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
};

/** JSON escaping turns one payload byte into at most six. */
const ESCAPE = 6;
export const SUPABASE_SYNC_LIMITS = {
  timeoutMs: 30_000,
  requestBytes: SYNC_LIMITS.pushBytes * ESCAPE + 64 * 1024,
  pageBytes: SYNC_LIMITS.pullBytes * ESCAPE + 64 * 1024,
  /** Every operation of a batch may come back as a conflict carrying a remote entity. */
  resultBytes: SYNC_LIMITS.pushOps * (SYNC_LIMITS.payloadBytes * ESCAPE + 4096),
  smallBytes: 64 * 1024,
} as const;

const METHODS = new Map(Object.entries(SYNC_RPC).map(([method, name]) => [name, method as keyof SyncTransport]));

function responseLimit(method: keyof SyncTransport): number {
  if (method === 'push' || method === 'lookup') return SUPABASE_SYNC_LIMITS.resultBytes;
  if (method === 'pull' || method === 'snapshot') return SUPABASE_SYNC_LIMITS.pageBytes;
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

function assertPublicKey(key: string) {
  if (key.startsWith('sb_publishable_')) return;
  if (claims(key)?.role === 'anon') return;
  throw new SqlitePreviewError('sqlitepreview_remote_sync_key');
}

function retryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, (date - Date.now()) / 1000) : undefined;
}

async function readBody(response: Response, limit: number): Promise<{ text: string; bytes: number }> {
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > limit) throw new InvalidSyncResponse('response_too_large');
  const reader = response.body?.getReader?.();
  if (!reader) {
    const text = await response.text();
    const bytes = utf8Length(text);
    if (bytes > limit) throw new InvalidSyncResponse('response_too_large');
    return { text, bytes };
  }
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > limit) {
      await reader.cancel().catch(() => undefined);
      throw new InvalidSyncResponse('response_too_large');
    }
    chunks.push(value);
  }
  const all = new Uint8Array(bytes);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.byteLength;
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(all), bytes };
  } catch {
    throw new InvalidSyncResponse('response_encoding');
  }
}

export function createSupabaseSyncTransport(options: SupabaseSyncTransportOptions): SyncTransport {
  if (!REMOTE_SYNC_ENABLED && options.harness !== true) throw new SqlitePreviewError('sqlitepreview_remote_sync_disabled');
  const origin = loopbackOrigin(options.url);
  assertPublicKey(options.apiKey);
  const { auth, userId, appId } = options;
  if (!UUID_PATTERN.test(userId)) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
  if (appId !== 'preview' && appId !== 'dev') throw new SyncTransportError('unsupported_app');
  const send = options.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? SUPABASE_SYNC_LIMITS.timeoutMs;

  const token = async (): Promise<string> => {
    const session = await auth.ensureAccessToken();
    if (session.status === 'offline' || session.status === 'unavailable') throw new SyncTransportError('unavailable');
    if (session.status !== 'ready') throw new SyncTransportError('unauthenticated');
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

  const exchange = async (name: string, body: string, bearer: string, limit: number) => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const work = (async () => {
      const response = await send(`${origin}/rest/v1/rpc/${name}`, {
        method: 'POST',
        redirect: 'error',
        headers: { apikey: options.apiKey, Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body,
        signal: controller.signal,
      });
      const read = await readBody(response, response.ok ? limit : SUPABASE_SYNC_LIMITS.smallBytes);
      return { status: response.status, retry: retryAfter(response.headers.get('retry-after')), ...read };
    })();
    try {
      const result = await Promise.race([
        work,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new SyncTransportError('unavailable'));
          }, timeoutMs);
        }),
      ]);
      options.observe?.({ rpc: name, status: result.status, requestBytes: utf8Length(body), responseBytes: result.bytes, durationMs: Date.now() - started });
      return result;
    } catch (error) {
      controller.abort();
      work.catch(() => undefined);
      options.observe?.({ rpc: name, status: 0, requestBytes: utf8Length(body), responseBytes: 0, durationMs: Date.now() - started });
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };

  const rpc: RpcCaller = async (name, args) => {
    const method = METHODS.get(name);
    if (!method) throw new SyncTransportError('unsupported_protocol');
    const scope = args.p_request as SyncRequestScope;
    if (scope.expectedUserId !== userId) throw new SyncTransportError('owner_mismatch');
    if (scope.appId !== appId) throw new SyncTransportError('unsupported_app');
    const body = JSON.stringify(args);
    if (utf8Length(body) > SUPABASE_SYNC_LIMITS.requestBytes) throw new SyncTransportError('batch_too_large');

    let bearer = await token();
    let result = await exchange(name, body, bearer, responseLimit(method));
    await stillSignedIn();
    if (result.status === 401) {
      // PostgREST refuses the token before running the function, so one retry is safe.
      if (!(await auth.refreshSession())) throw new SyncTransportError('unauthenticated');
      bearer = await token();
      result = await exchange(name, body, bearer, responseLimit(method));
      await stillSignedIn();
    }

    let parsed: unknown = null;
    try {
      parsed = JSON.parse(result.text);
    } catch {
      if (result.status >= 200 && result.status < 300) throw new InvalidSyncResponse('response_json');
    }
    if (result.status >= 200 && result.status < 300) return { data: parsed, error: null };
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
