import type { ScoreRemote } from '../openingScore/transport';
import type { ScoreEvent } from '../openingScore/score';
import type { LibrarySyncRemote } from '../gameLibrary/sqlite/librarySyncProtocol.ts';
import { CloudOperationError } from './diagnostics.ts';
import { classifyAuthProbe, type AccountProbe } from './deletionDecision.ts';
import { authRequest, AuthTimeoutError, validAuthEmail } from './authRequest.ts';
import {
  classifySignupResponse,
  isPendingEmailConfirmation,
  mapSupabaseAuthError,
  readAuthSession,
  retryAfterSecondsFromMessage,
} from './authErrors.ts';
import {
  authConfirmRedirectUrl,
  authMailLanguage,
  isSupabaseConfigured,
  resolveSupabaseAnonKey,
  resolveSupabaseUrl,
} from './supabaseConfig.ts';
import type {
  CloudAuth,
  AuthAttemptOptions,
  AuthSessionVerdict,
  CloudAuthError,
  CloudAuthResult,
  CloudDocument,
  CloudPrivateBackupMeta,
  CloudPrivateBackupRecord,
  CloudRemote,
  CloudSession,
  CloudUser,
  SessionEnsureResult,
} from './types.ts';

type RefreshOutcome = 'renewed' | 'offline' | 'unavailable' | 'refused';
/** Typed result of one session renewal, for callers that must tell an outage from a refusal. */
export type SessionRenewal = { outcome: RefreshOutcome; rateLimited: boolean; retryAfter: string | null; observedAt: number };

/**
 * Language stored on the new account (`raw_user_meta_data.language`).
 * Later auth emails read `{{ .Data.language }}`. French if preferences
 * are not loaded yet. This does not read or send a confirmation token.
 */
async function readAuthEmailLanguage(): Promise<'fr' | 'en'> {
  try {
    const mod = await import('../preferences/PreferencesStore.ts');
    await mod.preferencesStore.ensureLoaded();
    return authMailLanguage(mod.preferencesStore.getPreferences().language);
  } catch {
    return 'fr';
  }
}

function retryAfterMsFromHeader(value: string | null): number {
  if (value) {
    const seconds = Number(value);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(Math.round(seconds * 1000), 60_000);
    const date = Date.parse(value);
    if (Number.isFinite(date)) return Math.min(Math.max(date - Date.now(), 0), 60_000);
  }
  return 5_000;
}

const ACCESS_TOKEN_REFRESH_SKEW_MS = 60_000;

function decodeBase64Url(value: string): string {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  if (typeof globalThis.atob === 'function') return globalThis.atob(padded);
  return Buffer.from(padded, 'base64').toString('utf8');
}

/** Local expiry hint only. The server remains the authority for a token. */
export function accessTokenExpiryMs(token: string): number | null {
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const parsed = JSON.parse(decodeBase64Url(payload)) as { exp?: unknown };
    return typeof parsed.exp === 'number' && Number.isFinite(parsed.exp) ? parsed.exp * 1000 : null;
  } catch {
    return null;
  }
}

export function authResponseExpired(status: number, body: string): boolean {
  if (status === 401) return true;
  if (status !== 403) return false;
  return /bad_jwt|jwt expired|token is expired|invalid jwt|jwt.*expired|session.*expired/i.test(body);
}

function headers(accessToken?: string): Record<string, string> {
  const anon = resolveSupabaseAnonKey() ?? '';
  const out: Record<string, string> = {
    apikey: anon,
    'Content-Type': 'application/json',
  };
  if (accessToken) out.Authorization = `Bearer ${accessToken}`;
  else out.Authorization = `Bearer ${anon}`;
  return out;
}

/** Best-effort server revoke. Never blocks the local sign-out. */
function forgetRemoteSession(url: string, token: string): void {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  const handle = timer as unknown as { unref?: () => void };
  handle.unref?.();
  void fetch(`${url}/auth/v1/logout`, {
    method: 'POST',
    headers: headers(token),
    signal: controller.signal,
  })
    .catch(() => undefined)
    .finally(() => clearTimeout(timer));
}

export class SupabaseCloudAuth implements CloudAuth {
  readonly localSignOutOnly = true;
  private accessToken: string | null = null;
  private generation = 0;
  private refreshFlight: Promise<boolean> | null = null;
  private refreshOutcomeFlight: Promise<RefreshOutcome> | null = null;
  private refreshLimited: { header: string | null; at: number } | null = null;
  private refreshDelay: { header: string; at: number } | null = null;
  private inspectFlight: Promise<AuthSessionVerdict> | null = null;
  private refreshGeneration = 0;
  private sessionWrites: Promise<unknown> = Promise.resolve();
  private refreshToken: string | null = null;
  private user: CloudUser | null = null;
  private nextRetryAt = 0;
  private readonly persist?: {
    load(): Promise<CloudSession | null>;
    save(session: CloudSession | null): Promise<void>;
  };

  constructor(persist?: {
    load(): Promise<CloudSession | null>;
    save(session: CloudSession | null): Promise<void>;
  }) {
    this.persist = persist;
  }

  get configured(): boolean {
    return isSupabaseConfigured();
  }

  async hydrate(): Promise<CloudUser | null> {
    const generation = ++this.generation;
    await this.sessionWrites.catch(() => undefined);
    const saved = (await this.persist?.load()) ?? null;
    if (generation !== this.generation) return this.user;
    if (
      !saved ||
      !saved.accessToken?.trim() ||
      !saved.user?.id ||
      typeof saved.user.email !== 'string'
    )
      return null;
    this.accessToken = saved.accessToken;
    this.refreshToken = saved.refreshToken ?? null;
    this.user = saved.user;
    return saved.user;
  }

  token(): string | null {
    return this.accessToken;
  }

  async getUser(): Promise<CloudUser | null> {
    return this.user;
  }

  async signUp(
    email: string,
    password: string,
    options?: AuthAttemptOptions,
  ): Promise<CloudAuthResult> {
    const generation = ++this.generation;
    const language = await readAuthEmailLanguage();
    const username = options?.username?.trim();
    return this.postAuth(
      '/auth/v1/signup',
      { email, password },
      authConfirmRedirectUrl(language),
      username ? { language, username } : { language },
      'signup',
      options,
      generation,
    );
  }

  async signIn(
    email: string,
    password: string,
    options?: AuthAttemptOptions,
  ): Promise<CloudAuthResult> {
    const generation = ++this.generation;
    return this.postAuth(
      '/auth/v1/token?grant_type=password',
      { email, password },
      null,
      undefined,
      'password',
      options,
      generation,
    );
  }

  async signOut(): Promise<void> {
    ++this.generation;
    const url = resolveSupabaseUrl();
    const token = this.accessToken;
    this.accessToken = null;
    this.refreshToken = null;
    this.user = null;
    if (url && token) forgetRemoteSession(url, token);
    await this.writeSession(null);
  }

  private writeSession(
    session: CloudSession | null,
    current: () => boolean = () => true,
  ): Promise<void> {
    const write = this.sessionWrites
      .catch(() => {})
      .then(async () => {
        if (!current()) return;
        const previous = (await this.persist?.load()) ?? null;
        if (!current()) return;
        await this.persist?.save(session);
        // Compensate inside this queue before a newer session can commit.
        if (!current()) await this.persist?.save(previous);
      });
    this.sessionWrites = write;
    return write;
  }

  async resendSignupConfirmation(email: string): Promise<{ ok: boolean; error?: CloudAuthError }> {
    if (!validAuthEmail(email)) return { ok: false, error: 'email_invalid' };
    const url = resolveSupabaseUrl();
    if (!url || !this.configured) return { ok: false, error: 'unconfigured' };
    const language = await readAuthEmailLanguage();
    const redirect = authConfirmRedirectUrl(language);
    const target = `${url}/auth/v1/resend${
      redirect ? `?redirect_to=${encodeURIComponent(redirect)}` : ''
    }`;
    try {
      const { response, json } = await authRequest(async (signal) => {
        const response = await fetch(target, {
          method: 'POST',
          headers: headers(),
          body: JSON.stringify({ email, type: 'signup' }),
          signal,
        });
        return { response, json: await response.json().catch(() => ({})) };
      });
      if (response.ok) return { ok: true };
      return { ok: false, error: mapSupabaseAuthError(response.status, json).error };
    } catch (error) {
      return { ok: false, error: error instanceof AuthTimeoutError ? 'timeout' : 'offline' };
    }
  }

  async recoverPassword(email: string): Promise<{ ok: boolean; error?: CloudAuthError }> {
    if (!validAuthEmail(email)) return { ok: false, error: 'email_invalid' };
    const url = resolveSupabaseUrl();
    if (!url || !this.configured) return { ok: false, error: 'unconfigured' };
    const language = await readAuthEmailLanguage();
    const redirect = authConfirmRedirectUrl(language);
    const target = `${url}/auth/v1/recover${
      redirect ? `?redirect_to=${encodeURIComponent(redirect)}` : ''
    }`;
    try {
      const { response, json } = await authRequest(async (signal) => {
        const response = await fetch(target, {
          method: 'POST',
          headers: headers(),
          body: JSON.stringify({ email }),
          signal,
        });
        return { response, json: await response.json().catch(() => ({})) };
      });
      if (response.ok) return { ok: true };
      return { ok: false, error: mapSupabaseAuthError(response.status, json).error };
    } catch (error) {
      return { ok: false, error: error instanceof AuthTimeoutError ? 'timeout' : 'offline' };
    }
  }

  async probeAccount(): Promise<AccountProbe> {
    const verdict = await this.inspectSession();
    if (verdict === 'gone') return 'gone';
    if (verdict === 'valid' || verdict === 'renewed') return 'exists';
    return 'unknown';
  }

  inspectSession(): Promise<AuthSessionVerdict> {
    if (this.inspectFlight) return this.inspectFlight;
    const work = this.inspectSessionOnce();
    const wrapped = work.finally(() => {
      if (this.inspectFlight === wrapped) this.inspectFlight = null;
    });
    this.inspectFlight = wrapped;
    return wrapped;
  }

  private async inspectSessionOnce(): Promise<AuthSessionVerdict> {
    const url = resolveSupabaseUrl();
    const owner = this.user?.id;
    const generation = this.generation;
    if (!owner || !this.accessToken) return 'absent';
    if (!url) return 'unavailable';
    if (this.rateLimited()) return 'unavailable';
    try {
      let renewed = false;
      for (let attempt = 0; attempt < 2; attempt++) {
        const token = this.accessToken;
        const { response, body } = await authRequest(async (signal) => {
          const response = await fetch(`${url.replace(/\/$/, '')}/auth/v1/user`, {
            headers: headers(token ?? undefined),
            signal,
          });
          return { response, body: await response.text() };
        });
        if (generation !== this.generation || this.user?.id !== owner) return 'unavailable';
        const classified = classifyAuthProbe(response.status, body, false);
        if (classified === 'gone') return 'gone';
        if (response.status === 429) {
          this.noteRateLimit(response.headers.get('retry-after'));
          return 'unavailable';
        }
        if (response.status >= 500 || response.status === 0) return 'unavailable';
        if (response.ok) {
          const row = JSON.parse(body) as { id?: string };
          if (row.id !== owner) return 'unavailable';
          return renewed ? 'renewed' : 'valid';
        }
        // Supabase Auth answers an expired access token with 403 bad_jwt, not only 401.
        if (!authResponseExpired(response.status, body) || attempt !== 0) return 'unavailable';
        const refreshed = await this.refreshSessionOutcome();
        if (refreshed === 'renewed') {
          renewed = true;
          continue;
        }
        return refreshed;
      }
    } catch (error) {
      return error instanceof AuthTimeoutError ? 'unavailable' : 'offline';
    }
    return 'unavailable';
  }

  retryAfterMs(): number {
    return Math.max(0, this.nextRetryAt - Date.now());
  }

  private noteRateLimit(header: string | null): void {
    const until = Date.now() + retryAfterMsFromHeader(header);
    if (until > this.nextRetryAt) this.nextRetryAt = until;
  }

  private rateLimited(): boolean {
    return this.retryAfterMs() > 0;
  }

  async readRemoteUsername(): Promise<string | null> {
    const profile = await this.readRemoteProfile();
    return profile?.username ?? null;
  }

  async publishRemoteUsername(username: string): Promise<void> {
    await this.publishRemoteProfile({ username });
  }

  async readRemoteProfile(): Promise<import('./sharedProfile.ts').RemoteSharedProfile | null> {
    const row = await this.readRemoteUser();
    if (!row) return null;
    const meta = row.user_metadata ?? {};
    const username = typeof meta.username === 'string' && meta.username.trim() ? meta.username.trim() : null;
    const mascotId = typeof meta.mascotId === 'string' && meta.mascotId.trim() ? meta.mascotId.trim() : null;
    const hasAvatar = typeof meta.hasAvatar === 'boolean' ? meta.hasAvatar : null;
    return {
      username,
      usernamePresent: typeof meta.username === 'string',
      mascotId,
      mascotPresent: Object.prototype.hasOwnProperty.call(meta, 'mascotId'),
      hasAvatar,
      avatarRemoved: meta.avatarRemoved === true,
    };
  }

  async publishRemoteProfile(patch: import('./sharedProfile.ts').SharedProfilePatch): Promise<void> {
    const url = resolveSupabaseUrl();
    const owner = this.user?.id;
    if (!url || !owner) throw new Error('profile_unconfigured');
    if (this.rateLimited()) throw new Error('profile_rate_limited');
    const data: Record<string, string | boolean | null> = {};
    if (patch.username !== undefined) data.username = patch.username?.trim() || null;
    if (patch.mascotId !== undefined) data.mascotId = patch.mascotId;
    if (patch.hasAvatar !== undefined) data.hasAvatar = patch.hasAvatar;
    if (patch.avatarRemoved !== undefined) data.avatarRemoved = patch.avatarRemoved;
    const response = await this.authorizedFetch(`${url.replace(/\/$/, '')}/auth/v1/user`, {
      method: 'PUT',
      body: JSON.stringify({ data }),
    });
    if (this.user?.id !== owner) throw new Error('profile_owner_changed');
    if (response.status === 429) {
      this.noteRateLimit(response.headers.get('retry-after'));
      throw new Error('profile_rate_limited');
    }
    if (response.status === 401 || response.status === 403) throw new Error('profile_session_expired');
    if (!response.ok) throw new Error('profile_publish_failed');
  }

  async readRemoteAvatar(): Promise<import('./sharedProfile.ts').RemoteAvatarRead> {
    const ensured = await this.ensureAccessToken();
    if (ensured.status !== 'ready') return { status: 'unavailable' };
    const { downloadAvatarObjectResult } = await import('../profile/avatarRemote.ts');
    const read = await downloadAvatarObjectResult(ensured.userId, ensured.token);
    if (read.status !== 'unavailable' || this.user?.id !== ensured.userId) return read;
    const refreshed = await this.refreshSessionOutcome();
    if (refreshed !== 'renewed' || !this.accessToken || this.user?.id !== ensured.userId) return read;
    return downloadAvatarObjectResult(ensured.userId, this.accessToken);
  }

  private async readRemoteUser(): Promise<{
    user_metadata?: { username?: string; mascotId?: string; hasAvatar?: boolean; avatarRemoved?: boolean };
  } | null> {
    const url = resolveSupabaseUrl();
    if (!url) return null;
    if (this.rateLimited()) return null;
    try {
      const response = await this.authorizedFetch(`${url.replace(/\/$/, '')}/auth/v1/user`, {});
      const body = await response.text();
      if (response.status === 429) {
        this.noteRateLimit(response.headers.get('retry-after'));
        return null;
      }
      if (!response.ok) return null;
      return JSON.parse(body) as {
        user_metadata?: { username?: string; mascotId?: string; hasAvatar?: boolean; avatarRemoved?: boolean };
      };
    } catch {
      return null;
    }
  }

  refreshSession(): Promise<boolean> {
    return this.refreshSessionOutcome().then((outcome) => outcome === 'renewed');
  }

  renewalLimit(): Pick<SessionRenewal, 'retryAfter' | 'observedAt'> | null {
    return this.refreshLimited && this.rateLimited() ? { retryAfter: this.refreshLimited.header, observedAt: this.refreshLimited.at } : null;
  }

  async renewSession(): Promise<SessionRenewal> {
    const outcome = await this.refreshSessionOutcome();
    const limited = outcome === 'unavailable' ? this.refreshLimited : null;
    const delay = limited ?? (outcome === 'unavailable' ? this.refreshDelay : null);
    return { outcome, rateLimited: limited !== null, retryAfter: delay?.header ?? null, observedAt: delay?.at ?? Date.now() };
  }

  /**
   * Return a usable access token. An expired token is renewed once through the
   * shared refresh flight. A missing or refused refresh asks for a new sign-in.
   * Local account data is left untouched.
   */
  async ensureAccessToken(): Promise<SessionEnsureResult> {
    const owner = this.user?.id;
    const token = this.accessToken;
    if (!owner || !token) return { status: 'absent' };
    const expiry = accessTokenExpiryMs(token);
    const needsRefresh = expiry != null && expiry - Date.now() <= ACCESS_TOKEN_REFRESH_SKEW_MS;
    if (!needsRefresh) return { status: 'ready', token, userId: owner };
    const outcome = await this.refreshSessionOutcome();
    if (this.user?.id !== owner) return { status: 'absent' };
    if (outcome === 'renewed' && this.accessToken) {
      return { status: 'ready', token: this.accessToken, userId: owner };
    }
    if (outcome === 'offline') return { status: 'offline' };
    if (outcome === 'refused') return { status: 'expired' };
    return { status: 'unavailable' };
  }

  /** One authenticated retry after a shared refresh. Never loops. */
  async authorizedFetch(url: string, init: RequestInit, retried = false): Promise<Response> {
    const ensured = await this.ensureAccessToken();
    if (ensured.status !== 'ready') {
      throw new Error(
        ensured.status === 'absent'
          ? 'session_absent'
          : ensured.status === 'expired'
            ? 'session_expired'
            : ensured.status === 'offline'
              ? 'session_offline'
              : 'session_unavailable',
      );
    }
    const token = ensured.token;
    const owner = ensured.userId;
    const { response, body } = await authRequest(async (signal) => {
      const response = await fetch(url, {
        ...init,
        signal: init.signal ?? signal,
        headers: {
          ...headers(token),
          ...(init.headers as Record<string, string> | undefined),
        },
      });
      return { response, body: await response.clone().text().catch(() => '') };
    });
    if (retried || this.user?.id !== owner) return response;
    const expired = authResponseExpired(response.status, body);
    const opaqueForbidden = response.status === 403 && !body;
    if (!expired && !opaqueForbidden) return response;
    const refreshed = await this.refreshSessionOutcome();
    if (refreshed !== 'renewed' || this.user?.id !== owner) return response;
    return this.authorizedFetch(url, init, true);
  }

  private refreshSessionOutcome(): Promise<RefreshOutcome> {
    if (this.refreshOutcomeFlight && this.refreshGeneration === this.generation) return this.refreshOutcomeFlight;
    this.refreshGeneration = this.generation;
    const work = this.refreshSessionOnce();
    const wrapped = work.finally(() => {
      if (this.refreshOutcomeFlight === wrapped) this.refreshOutcomeFlight = null;
      if (this.refreshFlight) this.refreshFlight = null;
    });
    this.refreshOutcomeFlight = wrapped;
    this.refreshFlight = wrapped.then((outcome) => outcome === 'renewed');
    return wrapped;
  }

  private async refreshSessionOnce(): Promise<RefreshOutcome> {
    const url = resolveSupabaseUrl();
    if (!url) return 'unavailable';
    if (this.rateLimited()) {
      this.refreshLimited ??= { header: String(Math.ceil(this.retryAfterMs() / 1000)), at: Date.now() };
      return 'unavailable';
    }
    this.refreshLimited = null;
    this.refreshDelay = null;
    if (!this.refreshToken) return 'refused';
    const originalToken = this.accessToken;
    const originalRefresh = this.refreshToken;
    try {
      const { response, json } = await authRequest(async (signal) => {
        const response = await fetch(`${url}/auth/v1/token?grant_type=refresh_token`, {
          method: 'POST',
          headers: headers(),
          body: JSON.stringify({ refresh_token: originalRefresh }),
          signal,
        });
        const json = (await response.json().catch(() => ({}))) as {
          access_token?: string;
          refresh_token?: string;
          user?: { id?: string; email?: string };
        };
        return { response, json };
      });
      if (this.accessToken !== originalToken || this.refreshToken !== originalRefresh) return 'unavailable';
      if (response.status === 429) {
        this.refreshLimited = { header: response.headers.get('retry-after'), at: Date.now() };
        this.noteRateLimit(response.headers.get('retry-after'));
        return 'unavailable';
      }
      if (response.status >= 500 || response.status === 0) {
        const header = response.headers.get('retry-after');
        if (header) this.refreshDelay = { header, at: Date.now() };
        return 'unavailable';
      }
      if (!response.ok || !json.access_token || !json.user?.id || json.user.id !== this.user?.id) return 'refused';
      const user = { id: json.user.id, email: json.user.email ?? this.user?.email ?? '' };
      const current = () =>
        this.accessToken === originalToken && this.refreshToken === originalRefresh;
      await this.writeSession(
        {
          accessToken: json.access_token,
          refreshToken: json.refresh_token ?? originalRefresh,
          user,
        },
        current,
      );
      if (!current()) return 'unavailable';
      this.accessToken = json.access_token;
      this.refreshToken = json.refresh_token ?? originalRefresh;
      this.user = user;
      return 'renewed';
    } catch (error) {
      return error instanceof AuthTimeoutError ? 'unavailable' : 'offline';
    }
  }

  private async postAuth(
    path: string,
    body: { email: string; password: string },
    redirectTo?: string | null,
    data?: { language: 'fr' | 'en'; username?: string },
    intent: 'signup' | 'password' = 'password',
    options?: AuthAttemptOptions,
    generation = this.generation,
  ): Promise<CloudAuthResult> {
    const url = resolveSupabaseUrl();
    if (!url || !this.configured) return { ok: false, error: 'unconfigured' };
    if (!validAuthEmail(body.email)) return { ok: false, error: 'email_invalid' };
    if (!body.password || (intent === 'signup' && body.password.length < 6))
      return { ok: false, error: 'weak_password' };
    const originalSession: CloudSession | null =
      this.accessToken && this.user
        ? {
            accessToken: this.accessToken,
            refreshToken: this.refreshToken ?? undefined,
            user: this.user,
          }
        : null;
    const current = () => generation === this.generation && !options?.abandoned?.();
    if (!current()) return { ok: false, error: 'unexpected' };
    const join = path.includes('?') ? '&' : '?';
    const target = `${url}${path}${
      redirectTo ? `${join}redirect_to=${encodeURIComponent(redirectTo)}` : ''
    }`;
    const payload = data ? { ...body, data } : body;
    try {
      const { response, json } = await authRequest(async (signal) => {
        const response = await fetch(target, {
          method: 'POST',
          headers: headers(),
          body: JSON.stringify(payload),
          signal,
        });
        return { response, json: await response.json().catch(() => ({})) };
      });
      if (!current()) return { ok: false, error: 'unexpected' };
      if (intent === 'signup') {
        const classified = classifySignupResponse(response.status, json);
        const email = readAuthSession(json).email ?? body.email;
        if (classified.kind === 'ambiguous') {
          return { ok: false, error: 'signup_ambiguous', email };
        }
        if (classified.kind === 'confirmation') {
          return {
            ok: false,
            error: 'confirm_email',
            email,
            pendingUserId: readAuthSession(json).userId ?? undefined,
          };
        }
        if (classified.kind === 'taken') return { ok: false, error: 'email_taken', email };
        if (classified.kind === 'error') {
          return {
            ok: false,
            error: classified.error,
            email,
            retryAfterSeconds: classified.retryAfterSeconds,
          };
        }
      } else if (isPendingEmailConfirmation(response.status, json)) {
        return {
          ok: false,
          error: 'confirm_email',
          email: readAuthSession(json).email ?? body.email,
        };
      }
      const session = readAuthSession(json);
      if (!response.ok || !session.accessToken || !session.userId) {
        const mapped = mapSupabaseAuthError(response.status, json);
        return {
          ...mapped,
          retryAfterSeconds: retryAfterSecondsFromMessage(mapped.message ?? ''),
        };
      }
      const user = { id: session.userId, email: session.email ?? body.email };
      try {
        await this.writeSession(
          {
            accessToken: session.accessToken,
            refreshToken: session.refreshToken ?? undefined,
            user,
          },
          current,
        );
      } catch {
        return { ok: false, error: 'local_save_failed' };
      }
      if (!current()) {
        if (generation === this.generation)
          await this.writeSession(originalSession, () => generation === this.generation);
        return { ok: false, error: 'unexpected' };
      }
      this.accessToken = session.accessToken;
      this.refreshToken = session.refreshToken;
      this.user = user;
      return { ok: true, user };
    } catch (error) {
      return { ok: false, error: error instanceof AuthTimeoutError ? 'timeout' : 'offline' };
    }
  }
}

function remoteHttpError(status: number, body: string, stage: string): CloudOperationError {
  let code: string | undefined;
  let message = '';
  try {
    const parsed = JSON.parse(body);
    code = ['42703', '42P01', '42501', '23505', 'PGRST202', 'PGRST204', 'PGRST205'].includes(parsed.code)
      ? parsed.code
      : undefined;
    message = typeof parsed.message === 'string' ? parsed.message : '';
  } catch { /* no raw response in diagnostic */ }
  const kind = status === 401 ? 'session_expired'
    : ((code === '42703' || code === 'PGRST204') && /revision/i.test(message)) ? 'schema_revision_missing'
    // PGRST202 = missing RPC (e.g. stage_opening_score_replace before migration).
    : code === '42P01' || code === 'PGRST205' || code === 'PGRST202'
      || (status === 404 && /user_(documents|private_backups)/i.test(body))
      || (status === 404 && /function.*not found|Could not find the function/i.test(`${message}\n${body}`))
      ? 'schema_missing'
    : status === 403 || code === '42501' ? 'remote_permission'
    : status === 409 || code === '23505' ? 'sync_conflict'
    : status === 413 || status === 507 ? 'local_quota'
    : 'remote_service';
  return new CloudOperationError(kind, stage, 'remote', status, code);
}

/** PostgREST page size. Never treat a single partial page as a full inventory. */
export const SUPABASE_LIST_PAGE_SIZE = 1000;

export class SupabaseCloudRemote implements CloudRemote {
  private readonly auth: SupabaseCloudAuth;

  constructor(auth: SupabaseCloudAuth) {
    this.auth = auth;
  }

  private async authorizedFetch(
    url: string,
    init: RequestInit,
    retried = false,
  ): Promise<Response> {
    const token = this.auth.token();
    if (!token) throw new Error('unconfigured');
    const response = await authRequest(signal => fetch(url, {
      signal,
      ...init,
      headers: { ...headers(token), ...(init.headers as Record<string, string> | undefined) },
    }));
    if (
      (response.status === 401 || response.status === 403) &&
      !retried &&
      this.auth.token() === token &&
      (await this.auth.refreshSession())
    ) {
      return this.authorizedFetch(url, init, true);
    }
    return response;
  }

  openingScoreRemote(ownerId: string): ScoreRemote {
    const request = async (name: string, args: Record<string, unknown>) => {
      const url = resolveSupabaseUrl();
      if (!url) throw new Error('unconfigured');
      const response = await this.authorizedFetch(`${url}/rest/v1/rpc/${name}`, {
        method: 'POST',
        body: JSON.stringify({ ...args, p_expected_owner: ownerId }),
      });
      if (response.status === 404) throw new CloudOperationError('schema_missing', 'score.transfer', 'remote', 404);
      if (!response.ok) throw remoteHttpError(response.status, await response.text(), 'score.transfer');
      return response;
    };
    return {
      async push(generation, events) {
        await request('append_opening_score_events', { p_generation: generation, p_events: events });
      },
      async pull(generation, after) {
        const response = await request('pull_opening_score_events', { p_generation: generation, p_after: after });
        return response.json();
      },
    };
  }

  /**
   * Paginated game-library journal remote (Lot 06).
   * Requires prepared RPCs append/pull_library_sync_events — not applied to production.
   */
  gameLibraryRemote(ownerId: string): LibrarySyncRemote {
    const request = async (name: string, args: Record<string, unknown>) => {
      const url = resolveSupabaseUrl();
      if (!url) throw new Error('unconfigured');
      const response = await this.authorizedFetch(`${url}/rest/v1/rpc/${name}`, {
        method: 'POST',
        body: JSON.stringify({ ...args, p_expected_owner: ownerId }),
      });
      if (response.status === 404) {
        throw new CloudOperationError('schema_missing', 'library.transfer', 'remote', 404);
      }
      if (!response.ok) throw remoteHttpError(response.status, await response.text(), 'library.transfer');
      return response;
    };
    return {
      async push(generation, events) {
        await request('append_library_sync_events', {
          p_generation: generation,
          p_events: events.map((event) => ({
            kind: event.kind,
            id: event.id,
            revision: event.revision,
            digest: event.digest,
            payload: event.payload,
          })),
        });
      },
      async pull(generation, after) {
        const response = await request('pull_library_sync_events', {
          p_generation: generation,
          p_after: after,
        });
        return response.json();
      },
    };
  }

  private async fetchAllPages<T>(
    buildUrl: (offset: number) => string,
    stage: string,
    mapRow: (row: unknown) => T,
  ): Promise<T[]> {
    const out: T[] = [];
    let offset = 0;
    for (;;) {
      const to = offset + SUPABASE_LIST_PAGE_SIZE - 1;
      const response = await this.authorizedFetch(buildUrl(offset), {
        method: 'GET',
        headers: {
          Range: `${offset}-${to}`,
          Prefer: 'count=exact',
        },
      });
      const body = await authRequest(() => response.text());
      if (!response.ok && response.status !== 206) {
        throw remoteHttpError(response.status, body, stage);
      }
      let decoded: unknown;
      try {
        decoded = JSON.parse(body);
      } catch {
        throw new CloudOperationError('remote_service', `${stage}.invalid_json`, 'remote', response.status);
      }
      if (!Array.isArray(decoded)) {
        throw new CloudOperationError('remote_service', `${stage}.invalid_response`, 'remote');
      }
      for (const row of decoded) out.push(mapRow(row));
      // A short page ends the inventory. A full page is never treated as complete.
      if (decoded.length < SUPABASE_LIST_PAGE_SIZE) break;
      offset += SUPABASE_LIST_PAGE_SIZE;
      if (offset > 500_000) {
        throw new CloudOperationError('remote_service', `${stage}.pagination_overflow`, 'remote');
      }
    }
    return out;
  }

  async listDocuments(userId: string): Promise<CloudDocument[]> {
    const url = resolveSupabaseUrl();
    if (!url) throw new CloudOperationError('remote_service', 'remote.list.config', 'remote');
    const base = `${url}/rest/v1/user_documents?user_id=eq.${encodeURIComponent(userId)}&select=doc_key,payload,updated_at,deleted_at,revision&order=doc_key.asc`;
    return this.fetchAllPages(
      (from) => `${base}&limit=${SUPABASE_LIST_PAGE_SIZE}&offset=${from}`,
      'remote.list',
      (raw) => {
        const row = raw as {
          doc_key: string;
          payload: unknown;
          updated_at: string;
          deleted_at: string | null;
          revision: number;
        };
        if (
          !row ||
          typeof row.doc_key !== 'string' ||
          !Number.isSafeInteger(row.revision) ||
          row.revision < 1
        ) {
          throw new CloudOperationError('remote_service', 'remote.list.invalid_response', 'remote');
        }
        // Keep tombstones — deletes and revision floors depend on them.
        return {
          docKey: row.doc_key,
          payload:
            row.payload == null
              ? null
              : typeof row.payload === 'string'
                ? row.payload
                : JSON.stringify(row.payload),
          updatedAt: row.updated_at,
          deletedAt: row.deleted_at,
          revision: row.revision ?? 1,
        };
      },
    );
  }

  /**
   * Atomic keep-local replace via prepared RPC.
   * Sequential REST upserts are intentionally unsupported.
   */
  async replaceWorkspaceAtomic(
    userId: string,
    input: {
      documents: Array<{
        docKey: string;
        payload: string | null;
        deletedAt: string | null;
        updatedAt: string;
      }>;
      generationDocKey: string;
      generationPayload: string;
      newGeneration: number;
      score?: { expectedGeneration: number; token: string; events: readonly ScoreEvent[]; assertCurrent?: () => void | Promise<void> };
    },
  ): Promise<{ ok: true; generation: number; documentCount: number }> {
    const url = resolveSupabaseUrl();
    if (!url) {
      throw new CloudOperationError('remote_service', 'remote.replace_workspace.config', 'remote');
    }
    let generationPayload: unknown;
    try {
      generationPayload = JSON.parse(input.generationPayload);
    } catch {
      throw new CloudOperationError(
        'remote_service',
        'remote.replace_workspace.invalid_generation',
        'remote',
      );
    }
    const documents = input.documents.map((doc) => {
      let payload: unknown = null;
      if (doc.payload != null) {
        try {
          payload = JSON.parse(doc.payload);
        } catch {
          payload = doc.payload;
        }
      }
      return {
        doc_key: doc.docKey,
        payload,
        deleted_at: doc.deletedAt,
        updated_at: doc.updatedAt,
      };
    });
    if (input.score) {
      const { scoreTransferPages } = await import('../openingScore/transport.ts');
      for (const events of scoreTransferPages(input.score.events)) {
        await input.score.assertCurrent?.();
        const staged = await this.authorizedFetch(`${url}/rest/v1/rpc/stage_opening_score_replace`, {
          method: 'POST',
          body: JSON.stringify({ p_owner: userId, p_token: input.score.token, p_events: events }),
        });
        if (!staged.ok) throw remoteHttpError(staged.status, await staged.text(), 'score.stage_replace');
      }
    }
    await input.score?.assertCurrent?.();
    const rpc = input.score ? 'replace_workspace_with_score' : 'replace_user_workspace_atomic';
    const response = await this.authorizedFetch(`${url}/rest/v1/rpc/${rpc}`, {
      method: 'POST',
      body: JSON.stringify({
        p_documents: documents,
        p_generation_doc_key: input.generationDocKey,
        p_generation_payload: generationPayload,
        p_new_generation: input.newGeneration,
        ...(input.score ? {
          p_owner: userId,
          p_token: input.score.token,
          p_event_count: input.score.events.length,
          p_expected_generation: input.score.expectedGeneration,
        } : {}),
      }),
    });
    const body = await authRequest(() => response.text());
    if (response.status === 404 || response.status === 406) {
      throw new CloudOperationError(
        'schema_missing',
        'remote.replace_workspace.migration_pending',
        'remote',
        response.status,
      );
    }
    if (!response.ok) {
      throw remoteHttpError(response.status, body, 'remote.replace_workspace');
    }
    let decoded: unknown;
    try {
      decoded = JSON.parse(body);
    } catch {
      throw new CloudOperationError(
        'remote_service',
        'remote.replace_workspace.invalid_json',
        'remote',
        response.status,
      );
    }
    const row = decoded as {
      ok?: boolean;
      generation?: number;
      document_count?: number;
    };
    if (!row || row.ok !== true || typeof row.generation !== 'number') {
      throw new CloudOperationError(
        'remote_service',
        'remote.replace_workspace.invalid_response',
        'remote',
      );
    }
    return {
      ok: true,
      generation: row.generation,
      documentCount: row.document_count ?? documents.length,
    };
  }

  async upsertDocument(userId: string, doc: CloudDocument): Promise<void> {
    const url = resolveSupabaseUrl();
    if (!url) throw new Error('unconfigured');
    const response = await this.authorizedFetch(
      doc.revision <= 1
        ? `${url}/rest/v1/user_documents?on_conflict=user_id,doc_key`
        : `${url}/rest/v1/user_documents?user_id=eq.${encodeURIComponent(userId)}&doc_key=eq.${encodeURIComponent(doc.docKey)}&revision=eq.${doc.revision - 1}`,
      {
        method: doc.revision <= 1 ? 'POST' : 'PATCH',
        headers: {
          Prefer:
            doc.revision <= 1
              ? 'resolution=ignore-duplicates,return=representation'
              : 'return=representation',
        },
        body: JSON.stringify({
          user_id: userId,
          doc_key: doc.docKey,
          payload: doc.payload ? JSON.parse(doc.payload) : null,
          updated_at: doc.updatedAt,
          deleted_at: doc.deletedAt,
          revision: doc.revision,
        }),
      },
    );
    if (!response.ok) {
      const body = await authRequest(() => response.text());
      throw remoteHttpError(response.status, body, 'remote.upsert');
    }
    let rows: unknown;
    try { rows = await authRequest(() => response.json()); } catch (error) {
      if (error instanceof SyntaxError) throw new CloudOperationError('remote_service', 'remote.upsert.invalid_json', 'remote', response.status);
      throw error;
    }
    if (!Array.isArray(rows) || rows.length !== 1) throw new CloudOperationError('sync_conflict', 'remote.upsert.compare_revision', 'remote', response.status);
  }

  async listPrivateBackups(userId: string): Promise<CloudPrivateBackupMeta[]> {
    const url = resolveSupabaseUrl();
    if (!url) throw new CloudOperationError('remote_service', 'remote.private_backups.config', 'remote');
    const probe = await this.authorizedFetch(
      `${url}/rest/v1/user_private_backups?user_id=eq.${encodeURIComponent(userId)}&select=id&limit=1`,
      { method: 'GET' },
    );
    if (probe.status === 404 || probe.status === 406) {
      throw new CloudOperationError(
        'schema_missing',
        'remote.private_backups.migration_pending',
        'remote',
        probe.status,
      );
    }
    if (probe.status === 401) {
      throw new CloudOperationError('session_expired', 'remote.private_backups.list', 'remote', 401);
    }
    if (probe.status === 403) {
      throw new CloudOperationError('remote_permission', 'remote.private_backups.list', 'remote', 403);
    }
    const base = `${url}/rest/v1/user_private_backups?user_id=eq.${encodeURIComponent(userId)}&select=id,created_at,label,source,keep_forever,inventory,content_sha256,byte_size&order=created_at.desc`;
    return this.fetchAllPages(
      (from) => `${base}&limit=${SUPABASE_LIST_PAGE_SIZE}&offset=${from}`,
      'remote.private_backups.list',
      (raw) => {
        const r = raw as {
          id: string;
          created_at: string;
          label?: string | null;
          source?: string | null;
          keep_forever?: boolean | null;
          inventory?: CloudPrivateBackupMeta['inventory'];
          content_sha256: string;
          byte_size: number;
        };
        if (!r || typeof r.id !== 'string') {
          throw new CloudOperationError(
            'remote_service',
            'remote.private_backups.invalid_response',
            'remote',
          );
        }
        const source =
          r.source === 'automatic' || r.source === 'manual'
            ? r.source
            : r.label?.startsWith('auto')
              ? 'automatic'
              : 'manual';
        return {
          id: r.id,
          createdAtIso: r.created_at,
          label: r.label ?? null,
          source,
          keepForever: r.keep_forever === true || source === 'manual',
          inventory: r.inventory ?? {
            folderCount: 0,
            fileCount: 0,
            lineCount: 0,
            sheetCount: 0,
            attemptCount: 0,
            gameCount: 0,
            preferencesIncluded: false,
            docKeyCount: 0,
          },
          byteSize: r.byte_size,
          contentSha256: r.content_sha256,
        };
      },
    );
  }

  async putPrivateBackup(
    userId: string,
    backup: CloudPrivateBackupRecord,
  ): Promise<CloudPrivateBackupMeta> {
    const url = resolveSupabaseUrl();
    if (!url) throw new CloudOperationError('remote_service', 'remote.private_backups.config', 'remote');
    const response = await this.authorizedFetch(
      `${url}/rest/v1/user_private_backups?on_conflict=user_id,content_sha256`,
      {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify({
          id: backup.id,
          user_id: userId,
          created_at: backup.createdAtIso,
          label: backup.label ?? null,
          source: backup.source ?? 'manual',
          keep_forever: backup.keepForever === true || backup.source === 'manual',
          inventory: backup.inventory,
          content_sha256: backup.contentSha256,
          byte_size: backup.byteSize,
          file_text: backup.fileText,
        }),
      },
    );
    const body = await authRequest(() => response.text());
    if (!response.ok) {
      throw remoteHttpError(response.status, body, 'remote.private_backups.put');
    }
    let rows: unknown;
    try {
      rows = JSON.parse(body);
    } catch {
      throw new CloudOperationError('remote_service', 'remote.private_backups.invalid_json', 'remote', response.status);
    }
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row || typeof row !== 'object') {
      throw new CloudOperationError('remote_service', 'remote.private_backups.invalid_response', 'remote');
    }
    const r = row as {
      id: string;
      created_at: string;
      label?: string | null;
      source?: string | null;
      keep_forever?: boolean | null;
      inventory?: CloudPrivateBackupMeta['inventory'];
      content_sha256: string;
      byte_size: number;
    };
    const source =
      r.source === 'automatic' || r.source === 'manual'
        ? r.source
        : backup.source ?? 'manual';
    return {
      id: r.id,
      createdAtIso: r.created_at,
      label: r.label ?? null,
      source,
      keepForever: r.keep_forever === true || source === 'manual',
      inventory: r.inventory ?? backup.inventory,
      byteSize: r.byte_size,
      contentSha256: r.content_sha256,
    };
  }

  async getPrivateBackup(
    userId: string,
    backupId: string,
  ): Promise<CloudPrivateBackupRecord | null> {
    const url = resolveSupabaseUrl();
    if (!url) throw new CloudOperationError('remote_service', 'remote.private_backups.config', 'remote');
    const response = await this.authorizedFetch(
      `${url}/rest/v1/user_private_backups?user_id=eq.${encodeURIComponent(userId)}&id=eq.${encodeURIComponent(backupId)}&select=id,created_at,label,inventory,content_sha256,byte_size,file_text`,
      { method: 'GET' },
    );
    const body = await authRequest(() => response.text());
    if (response.status === 404 || response.status === 406) return null;
    if (!response.ok) {
      throw remoteHttpError(response.status, body, 'remote.private_backups.get');
    }
    let decoded: unknown;
    try {
      decoded = JSON.parse(body);
    } catch {
      throw new CloudOperationError('remote_service', 'remote.private_backups.invalid_json', 'remote', response.status);
    }
    const row = Array.isArray(decoded) ? decoded[0] : null;
    if (!row || typeof row !== 'object') return null;
    const r = row as {
      id: string;
      created_at: string;
      label?: string | null;
      inventory?: CloudPrivateBackupMeta['inventory'];
      content_sha256: string;
      byte_size: number;
      file_text: string;
    };
    return {
      id: r.id,
      createdAtIso: r.created_at,
      label: r.label ?? null,
      inventory: r.inventory ?? {
        folderCount: 0,
        fileCount: 0,
        lineCount: 0,
        sheetCount: 0,
        attemptCount: 0,
        gameCount: 0,
        preferencesIncluded: false,
        docKeyCount: 0,
      },
      byteSize: r.byte_size,
      contentSha256: r.content_sha256,
      fileText: r.file_text,
    };
  }

  async deletePrivateBackup(userId: string, backupId: string): Promise<void> {
    const url = resolveSupabaseUrl();
    if (!url) throw new CloudOperationError('remote_service', 'remote.private_backups.config', 'remote');
    const response = await this.authorizedFetch(
      `${url}/rest/v1/user_private_backups?user_id=eq.${encodeURIComponent(userId)}&id=eq.${encodeURIComponent(backupId)}`,
      { method: 'DELETE' },
    );
    if (response.status === 404 || response.status === 406) return;
    if (!response.ok) {
      const body = await authRequest(() => response.text());
      throw remoteHttpError(response.status, body, 'remote.private_backups.delete');
    }
  }
}
