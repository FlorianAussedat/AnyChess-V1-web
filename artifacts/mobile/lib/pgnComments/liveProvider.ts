/**
 * Live EN→FR provider. Production path: the Supabase Edge Function
 * `pgn-translate` (DeepL API Free on the server). The DeepL key never
 * enters this bundle.
 */
import { UnconfiguredPgnTranslationProvider } from './unconfiguredProvider.ts';
import { classifyMyMemoryResponse, logPgnTranslate, parseRetryAfterMs } from './classifyMyMemory.ts';
import { recordPgnTranslateCall } from './pgnTranslateProbe.ts';
import { isEchoTranslation } from './fingerprint.ts';
import { tokensUnchanged } from './protectTokens.ts';
import type { PgnTranslationProvider, PgnTranslationProviderResult } from './types.ts';

const REQUEST_TIMEOUT_MS = 15_000;
export const ANYCHESS_TRANSLATE_CLIENT = 'anychess-pgn-1';
export const PGN_TRANSLATE_FUNCTION = 'pgn-translate';

let translationHold = false;

export function setPgnTranslationHold(hold: boolean): void {
  translationHold = hold;
}

export function isPgnTranslationHeld(): boolean {
  return translationHold;
}

function readPublic(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed || null;
}

function hostFromDomain(domain: string): string {
  return domain.replace(/^https?:\/\//, '').replace(/\/$/, '');
}

function resolveSupabaseFunctionsTranslateUrl(): string | null {
  // Rehearsal / Lab / disabled extras must never call real Edge Functions.
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { isSupabaseConfigured } = require('../cloud/supabaseConfig.ts') as {
      isSupabaseConfigured: () => boolean;
    };
    if (!isSupabaseConfigured()) return null;
  } catch {
    /* continue with env reads for Node tests without Expo */
  }
  const url =
    readPublic(process.env.EXPO_PUBLIC_SUPABASE_URL) ??
    readPublic(process.env.ANYCHESS_SUPABASE_URL);
  if (!url) return null;
  return `${url.replace(/\/$/, '')}/functions/v1/${PGN_TRANSLATE_FUNCTION}`;
}

function resolveSupabaseAnonKey(): string | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { isSupabaseConfigured } = require('../cloud/supabaseConfig.ts') as {
      isSupabaseConfigured: () => boolean;
    };
    if (!isSupabaseConfigured()) return null;
  } catch {
    /* Node tests */
  }
  return (
    readPublic(process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY) ??
    readPublic(process.env.ANYCHESS_SUPABASE_ANON_KEY)
  );
}

/** Public URL only — never a DeepL key. */
export function resolvePgnTranslateUrl(): string | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { isSupabaseConfigured } = require('../cloud/supabaseConfig.ts') as {
      isSupabaseConfigured: () => boolean;
    };
    // Rehearsal / Lab: ignore any leftover explicit translate hosts.
    if (!isSupabaseConfigured()) {
      const client = readPublic(process.env.EXPO_PUBLIC_APP_CLIENT)?.toLowerCase();
      if (client === 'rehearsal' || client === 'storagelab') return null;
    }
  } catch {
    /* continue */
  }
  const explicit =
    readPublic(process.env.EXPO_PUBLIC_PGN_TRANSLATE_URL) ??
    readPublic(process.env.ANYCHESS_PGN_TRANSLATE_URL);
  if (explicit) return explicit.replace(/\/$/, '');
  const supabaseFn = resolveSupabaseFunctionsTranslateUrl();
  if (supabaseFn) return supabaseFn;
  const domain = readPublic(process.env.EXPO_PUBLIC_DOMAIN);
  if (domain) return `https://${hostFromDomain(domain)}/api/pgn-comments/translate`;
  const devHost = resolveDevMetroHost();
  if (devHost) return `${devHost}/api/pgn-comments/translate`;
  return null;
}

function resolveDevMetroHost(): string | null {
  if (typeof __DEV__ === 'undefined' || !__DEV__) return null;
  try {
    const Constants = require('expo-constants') as {
      default?: { expoConfig?: { hostUri?: string } };
      expoConfig?: { hostUri?: string };
    };
    const hostUri =
      Constants.default?.expoConfig?.hostUri ?? Constants.expoConfig?.hostUri;
    if (!hostUri?.trim()) return null;
    const host = hostUri.replace(/\/$/, '').replace(/:\d+$/, '');
    const secure = /\.(exp\.direct|ngrok|replit|repl\.co)/i.test(host);
    return `${secure ? 'https' : 'http'}://${host}`;
  } catch {
    return null;
  }
}

function translateToken(): string | null {
  return (
    readPublic(process.env.EXPO_PUBLIC_PGN_TRANSLATE_TOKEN) ??
    readPublic(process.env.ANYCHESS_TRANSLATE_APP_TOKEN)
  );
}

/** Undefined uses the signed-in session. A string or null is test-only. */
let accessTokenForTests: string | null | undefined;

export function setUserAccessTokenForTests(token: string | null | undefined): void {
  accessTokenForTests = token;
}

async function resolveUserAccessToken(): Promise<string | null> {
  if (accessTokenForTests !== undefined) return accessTokenForTests;
  try {
    const { cloudSyncEngine } = await import('../cloud/cloudStore.ts');
    const live = cloudSyncEngine.getAccessToken();
    if (live) return live;
  } catch {
    /* engine unavailable in some tests */
  }
  try {
    const { defaultKeyValueStorage } = await import('../storage/AsyncKeyValueStorage.ts');
    const { CLOUD_SESSION_KEY } = await import('../cloud/syncableKeys.ts');
    const raw = await defaultKeyValueStorage.getItem(CLOUD_SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as { accessToken?: string };
    return readPublic(session.accessToken);
  } catch {
    return null;
  }
}

async function functionAuthHeaders(url: string): Promise<Record<string, string>> {
  if (!/\/functions\/v1\//.test(url)) return {};
  const anon = resolveSupabaseAnonKey();
  const userToken = await resolveUserAccessToken();
  const headers: Record<string, string> = {};
  if (anon) headers.apikey = anon;
  if (userToken && userToken !== anon) {
    headers.Authorization = `Bearer ${userToken}`;
  }
  return headers;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function classifyProxyStatus(httpStatus: number, bodyError?: string): PgnTranslationProviderResult['error'] {
  if (bodyError === 'quota' || httpStatus === 456) return 'quota';
  if (bodyError === 'rate_limited' || httpStatus === 429) return 'rate_limited';
  if (bodyError === 'not_configured') return 'not_configured';
  // A function outage or a rejected function token is not a missing client config.
  if (httpStatus === 401 || httpStatus === 403 || (httpStatus >= 500 && httpStatus <= 504)) {
    return 'offline';
  }
  if (bodyError === 'offline' || httpStatus === 503) {
    return 'offline';
  }
  if (bodyError === 'timeout') return 'timeout';
  const classified = classifyMyMemoryResponse({ httpStatus });
  if (classified.error === 'rate_limited') return 'rate_limited';
  if (classified.error === 'quota') return 'quota';
  return classified.error === 'timeout' ? 'timeout' : classified.error === 'offline' ? 'offline' : 'rejected';
}

type ProxyUsage = {
  characterCount: number;
  characterLimit: number;
  remaining: number;
};

export async function translateViaProxy(
  url: string,
  batch: { id: string; text: string; context?: string }[],
): Promise<PgnTranslationProviderResult[]> {
  const started = Date.now();
  if (/\/functions\/v1\//.test(url)) {
    const userToken = await resolveUserAccessToken();
    if (!userToken) {
      recordPgnTranslateCall({
        classifiedError: 'not_configured',
        reason: 'signed_out',
        durationMs: 0,
      });
      return batch.map((item) => ({ id: item.id, error: 'not_configured' as const }));
    }
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-AnyChess-Client': ANYCHESS_TRANSLATE_CLIENT,
    ...(await functionAuthHeaders(url)),
  };
  const token = translateToken();
  if (token) headers['X-AnyChess-Translate-Token'] = token;
  let response: Response;
  try {
    response = await fetchWithTimeout(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ items: batch }),
    });
  } catch (error) {
    const aborted =
      (error instanceof Error && error.name === 'AbortError') ||
      (typeof DOMException !== 'undefined' &&
        error instanceof DOMException &&
        error.name === 'AbortError');
    recordPgnTranslateCall({
      classifiedError: aborted ? 'timeout' : 'offline',
      reason: aborted ? 'aborted' : 'network',
      durationMs: Date.now() - started,
    });
    return batch.map((item) => ({ id: item.id, error: aborted ? 'timeout' : 'offline' }));
  }

  let body: {
    error?: string;
    retryAfterMs?: number;
    usage?: ProxyUsage | null;
    items?: { id?: string; text?: string; error?: string }[];
    backend?: string;
  } = {};
  try {
    body = (await response.json()) as typeof body;
  } catch {
    body = {};
  }
  const retryAfterMs =
    typeof body.retryAfterMs === 'number'
      ? body.retryAfterMs
      : parseRetryAfterMs(response.headers.get('retry-after'));
  const classified = classifyProxyStatus(response.status, body.error);
  logPgnTranslate('proxy', {
    httpStatus: response.status,
    durationMs: Date.now() - started,
    batch: batch.length,
    error: body.error,
    backend: body.backend,
    characterCount: body.usage?.characterCount,
    characterLimit: body.usage?.characterLimit,
  });
  recordPgnTranslateCall({
    httpStatus: response.status,
    classifiedError: response.ok && !body.error ? 'ok' : classified,
    reason: body.error ?? (response.ok ? 'ok' : `http${response.status}`),
    retryAfterMs,
    durationMs: Date.now() - started,
    usageCharacterCount: body.usage?.characterCount,
    usageCharacterLimit: body.usage?.characterLimit,
    backend: body.backend,
  });

  if (body.error === 'quota' || body.error === 'rate_limited' || body.error === 'offline' || body.error === 'not_configured' || body.error === 'timeout') {
    return batch.map((item) => ({
      id: item.id,
      error: body.error as PgnTranslationProviderResult['error'],
      retryAfterMs,
    }));
  }
  if (!response.ok) {
    return batch.map((item) => ({
      id: item.id,
      error: classified,
      retryAfterMs,
    }));
  }

  const rows = Array.isArray(body.items) ? body.items : [];
  return batch.map((item) => {
    const row = rows.find((entry) => entry.id === item.id);
    if (row?.error === 'quota' || row?.error === 'rate_limited' || row?.error === 'offline' || row?.error === 'not_configured' || row?.error === 'timeout' || row?.error === 'rejected' || row?.error === 'invalid') {
      return { id: item.id, error: row.error, retryAfterMs };
    }
    if (!row?.text) return { id: item.id, error: 'rejected' as const };
    if (!tokensUnchanged(item.text, row.text)) {
      return { id: item.id, error: 'invalid' as const };
    }
    if (isEchoTranslation(item.text, row.text)) {
      return { id: item.id, error: 'rejected' as const };
    }
    return { id: item.id, text: row.text };
  });
}

export class HttpPgnTranslationProvider implements PgnTranslationProvider {
  readonly configured = true;
  private readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  async translateComments(
    batch: { id: string; text: string; context?: string }[],
  ): Promise<PgnTranslationProviderResult[]> {
    if (isPgnTranslationHeld()) {
      return batch.map((item) => ({ id: item.id, error: 'held' as const }));
    }
    try {
      return await translateViaProxy(this.url, batch);
    } catch {
      return batch.map((item) => ({ id: item.id, error: 'offline' as const }));
    }
  }
}

export function createLivePgnTranslationProvider(): PgnTranslationProvider {
  const url = resolvePgnTranslateUrl();
  if (!url) return new UnconfiguredPgnTranslationProvider();
  return new HttpPgnTranslationProvider(url);
}
