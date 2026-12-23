/**
 * Shared Lecteur ↔ AnyLyseur session.
 *
 * Durable (versioned) persistence under StorageKeys.gameSession.
 * Autosave is debounced — call `scheduleSaveSharedGameSession` on selection /
 * tree changes only. Do **not** schedule saves on Stockfish UCI ticks.
 *
 * Never calls AsyncStorage.clear(); clears only the session key via
 * `clearSharedGameSession`.
 *
 * On SQLite Essai, each owner session owns one instance: storage, memory,
 * debounce timer, pending write, flush, and screen unmount stay on that
 * instance until the session closes.
 */
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { loadStoredJson } from '../storage/safeParse.ts';
import { resolvePrivateStore } from '../sqlitePreview/privateStoreRegistry.ts';
import type { ReaderGame } from './types.ts';

export const SHARED_GAME_SESSION_VERSION = 1 as const;
export const SHARED_GAME_SESSION_STORAGE_KEY = StorageKeys.gameSession.key;

/** Default debounce for selection/tree autosave (ms). */
export const SHARED_GAME_SESSION_DEBOUNCE_MS = 300;

export type SharedAnalysisCacheSummary = {
  /** How many tree nodes have a cached analysis entry. */
  analyzedNodeCount: number;
  /** Last position FEN that was analyzed (not a full engine dump). */
  lastFen?: string;
  profileId?: string;
};

/**
 * Versioned Lecteur/AnyLyseur session document.
 * Persists the ReaderGame (including exploration mutations), selection, and
 * lightweight analysis prefs — not a full Stockfish dump.
 */
export type SharedGameSession = {
  version: typeof SHARED_GAME_SESSION_VERSION;
  gameId: string;
  /** Serialized reader game including exploration tree mutations. */
  game: ReaderGame;
  currentNodeId: string | null;
  activeLineNodeIds: string[];
  boardFlipped: boolean;
  /**
   * Return point before first manual exploration move.
   * `null` = unset; `''` = start; otherwise a node id.
   */
  explorationOriginNodeId: string | null;
  analysisProfileId?: 'fast' | 'normal' | 'deep';
  analysisCacheSummary?: SharedAnalysisCacheSummary;
  updatedAt: number;
};

/** Legacy in-memory handoff shape (thin view of the session). */
export type SharedReaderPosition = {
  gameId: string;
  nodeId: string | null;
  fen: string;
  boardFlipped: boolean;
  activeLineNodeIds?: string[];
  updatedAt: number;
};

export type SharedGameSessionInput = Omit<SharedGameSession, 'updatedAt' | 'version'> & {
  version?: typeof SHARED_GAME_SESSION_VERSION;
  updatedAt?: number;
};

function isReaderGame(value: unknown): value is ReaderGame {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const g = value as Record<string, unknown>;
  return (
    typeof g.id === 'string' &&
    typeof g.initialFen === 'string' &&
    Array.isArray(g.moves) &&
    typeof g.nodesById === 'object' &&
    g.nodesById != null &&
    !Array.isArray(g.nodesById) &&
    Array.isArray(g.rootIds) &&
    typeof g.hasVariations === 'boolean' &&
    typeof g.headers === 'object' &&
    g.headers != null
  );
}

export function validateSharedGameSession(
  raw: unknown,
): SharedGameSession | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (o.version !== SHARED_GAME_SESSION_VERSION) return null;
  if (typeof o.gameId !== 'string' || o.gameId.length === 0) return null;
  if (!isReaderGame(o.game)) return null;
  if (o.currentNodeId != null && typeof o.currentNodeId !== 'string') return null;
  if (!Array.isArray(o.activeLineNodeIds)) return null;
  if (!o.activeLineNodeIds.every((id) => typeof id === 'string')) return null;
  if (typeof o.boardFlipped !== 'boolean') return null;
  if (
    o.explorationOriginNodeId != null &&
    typeof o.explorationOriginNodeId !== 'string'
  ) {
    return null;
  }
  if (typeof o.updatedAt !== 'number') return null;

  let analysisProfileId: SharedGameSession['analysisProfileId'];
  if (
    o.analysisProfileId === 'fast' ||
    o.analysisProfileId === 'normal' ||
    o.analysisProfileId === 'deep'
  ) {
    analysisProfileId = o.analysisProfileId;
  }

  let analysisCacheSummary: SharedAnalysisCacheSummary | undefined;
  if (o.analysisCacheSummary && typeof o.analysisCacheSummary === 'object') {
    const s = o.analysisCacheSummary as Record<string, unknown>;
    if (typeof s.analyzedNodeCount === 'number') {
      analysisCacheSummary = {
        analyzedNodeCount: s.analyzedNodeCount,
        lastFen: typeof s.lastFen === 'string' ? s.lastFen : undefined,
        profileId: typeof s.profileId === 'string' ? s.profileId : undefined,
      };
    }
  }

  return {
    version: SHARED_GAME_SESSION_VERSION,
    gameId: o.gameId,
    game: o.game,
    currentNodeId: (o.currentNodeId as string | null) ?? null,
    activeLineNodeIds: o.activeLineNodeIds as string[],
    boardFlipped: o.boardFlipped,
    explorationOriginNodeId:
      (o.explorationOriginNodeId as string | null) ?? null,
    analysisProfileId,
    analysisCacheSummary,
    updatedAt: o.updatedAt,
  };
}

function toSession(input: SharedGameSessionInput): SharedGameSession {
  return {
    version: SHARED_GAME_SESSION_VERSION,
    gameId: input.gameId,
    game: input.game,
    currentNodeId: input.currentNodeId,
    activeLineNodeIds: [...input.activeLineNodeIds],
    boardFlipped: input.boardFlipped,
    explorationOriginNodeId: input.explorationOriginNodeId,
    analysisProfileId: input.analysisProfileId,
    analysisCacheSummary: input.analysisCacheSummary
      ? { ...input.analysisCacheSummary }
      : undefined,
    updatedAt: input.updatedAt ?? Date.now(),
  };
}

function copySession(session: SharedGameSession): SharedGameSession {
  return {
    ...session,
    activeLineNodeIds: [...session.activeLineNodeIds],
    analysisCacheSummary: session.analysisCacheSummary
      ? { ...session.analysisCacheSummary }
      : undefined,
  };
}

function writeFailure(error: unknown): unknown {
  return error ?? new Error('shared_game_session_write_failed');
}

function positionFromSession(session: SharedGameSession): SharedReaderPosition {
  const fen =
    session.currentNodeId && session.game.nodesById[session.currentNodeId]
      ? session.game.nodesById[session.currentNodeId]!.fenAfter
      : session.game.initialFen;
  return {
    gameId: session.gameId,
    nodeId: session.currentNodeId,
    fen,
    boardFlipped: session.boardFlipped,
    activeLineNodeIds: session.activeLineNodeIds,
    updatedAt: session.updatedAt,
  };
}

/** One reader session: immutable storage, memory, timer, and pending write. */
export class SharedGameSessionStore {
  private storage: KeyValueStorage;
  private memorySession: SharedGameSession | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingSession: SharedGameSession | null = null;
  private debounceMs = SHARED_GAME_SESSION_DEBOUNCE_MS;
  private retired = false;
  private writeTail: Promise<void> = Promise.resolve();
  private writeFlight: Promise<void> | null = null;
  private unsavedSession: SharedGameSession | null = null;
  private lastWriteError: unknown = null;
  private writeFailed = false;
  private revision = 0;
  private pendingRevision = 0;
  private failedRevision = 0;
  private clearFailed = false;

  constructor(storage: KeyValueStorage = defaultKeyValueStorage) {
    this.storage = storage;
  }

  /** Drop timer, pending write, and memory. Later calls on this instance refuse. */
  retire(): void {
    this.retired = true;
    this.memorySession = null;
    this.pendingSession = null;
    this.unsavedSession = null;
    this.lastWriteError = null;
    this.writeFailed = false;
    this.clearFailed = false;
    this.failedRevision = 0;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  }

  /** Test helper — inject memory storage and reset caches. */
  replaceStorageForTests(next: KeyValueStorage, options?: { debounceMs?: number }): void {
    this.storage = next;
    if (options?.debounceMs != null) this.debounceMs = options.debounceMs;
    this.retired = false;
    this.memorySession = null;
    this.pendingSession = null;
    this.unsavedSession = null;
    this.lastWriteError = null;
    this.writeFailed = false;
    this.revision = 0;
    this.pendingRevision = 0;
    this.failedRevision = 0;
    this.clearFailed = false;
    this.writeFlight = null;
    this.writeTail = Promise.resolve();
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  }

  resetForTests(): void {
    this.retired = false;
    this.memorySession = null;
    this.pendingSession = null;
    this.unsavedSession = null;
    this.lastWriteError = null;
    this.writeFailed = false;
    this.revision = 0;
    this.pendingRevision = 0;
    this.failedRevision = 0;
    this.clearFailed = false;
    this.writeFlight = null;
    this.writeTail = Promise.resolve();
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.storage = defaultKeyValueStorage;
    this.debounceMs = SHARED_GAME_SESSION_DEBOUNCE_MS;
  }

  private assertUsable(): void {
    if (this.retired) {
      throw new Error('sqlitepreview_stale_session');
    }
  }

  private nextRevision(): number {
    this.revision += 1;
    return this.revision;
  }

  private markPersisted(revision: number): void {
    if (revision !== this.revision) return;
    this.unsavedSession = null;
    this.lastWriteError = null;
    this.writeFailed = false;
    this.failedRevision = 0;
    this.clearFailed = false;
  }

  private markFailed(revision: number, error: unknown, session: SharedGameSession | null, clearFailed: boolean): void {
    if (revision !== this.revision) return;
    this.unsavedSession = session;
    this.lastWriteError = writeFailure(error);
    this.writeFailed = true;
    this.failedRevision = revision;
    this.clearFailed = clearFailed;
  }

  /** Only a command already admitted to the write queue. A timer is not queued work. */
  private writeQueued(): boolean {
    return this.writeFlight != null;
  }

  private currentMutationFailed(): boolean {
    return this.writeFailed && this.failedRevision === this.revision;
  }

  private knownSession(gameId?: string): SharedGameSession | null | undefined {
    if (!this.memorySession) return undefined;
    if (gameId && this.memorySession.gameId !== gameId) return null;
    return copySession(this.memorySession);
  }

  private async writeSession(session: SharedGameSession, revision: number): Promise<void> {
    this.assertUsable();
    try {
      await this.storage.setItem(SHARED_GAME_SESSION_STORAGE_KEY, JSON.stringify(session));
      this.markPersisted(revision);
    } catch (error) {
      this.markFailed(revision, error, session, false);
      throw error;
    }
    this.assertUsable();
  }

  private async removeSession(revision: number): Promise<void> {
    this.assertUsable();
    try {
      await this.storage.removeItem(SHARED_GAME_SESSION_STORAGE_KEY);
      this.markPersisted(revision);
    } catch (error) {
      this.markFailed(revision, error, null, true);
      throw error;
    }
    this.assertUsable();
  }

  /** A flush retry stays on the revision captured when the retry was decided. */
  private async retryCurrentMutation(revision: number, session: SharedGameSession | null, clear: boolean): Promise<void> {
    if (revision !== this.revision) return;
    if (clear) await this.removeSession(revision);
    else if (session) await this.writeSession(session, revision);
  }

  /** Keep the in-flight write so flush cannot finish before persistence settles. */
  private enqueueWrite(work: () => Promise<void>): Promise<void> {
    const flight = this.writeTail.then(work);
    this.writeTail = flight.then(
      () => undefined,
      () => undefined,
    );
    this.writeFlight = flight;
    void flight.finally(() => {
      if (this.writeFlight === flight) this.writeFlight = null;
    }).catch(() => undefined);
    return flight;
  }

  async saveSharedGameSession(input: SharedGameSessionInput): Promise<SharedGameSession> {
    this.assertUsable();
    const session = toSession(input);
    const revision = this.nextRevision();
    this.memorySession = session;
    this.pendingSession = null;
    this.clearFailed = false;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    await this.enqueueWrite(() => this.writeSession(session, revision));
    return copySession(session);
  }

  scheduleSaveSharedGameSession(input: SharedGameSessionInput): SharedGameSession {
    this.assertUsable();
    const session = toSession(input);
    const revision = this.nextRevision();
    this.memorySession = session;
    this.pendingSession = session;
    this.pendingRevision = revision;
    this.clearFailed = false;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      const toWrite = this.pendingSession;
      const toRevision = this.pendingRevision;
      this.pendingSession = null;
      if (!toWrite || this.retired) return;
      void this.enqueueWrite(() => this.writeSession(toWrite, toRevision)).catch((error) => {
        console.error(error);
      });
    }, this.debounceMs);
    return copySession(session);
  }

  async flushSharedGameSession(): Promise<SharedGameSession | null> {
    this.assertUsable();
    let retriedRevision = 0;
    for (;;) {
      if (this.saveTimer) {
        clearTimeout(this.saveTimer);
        this.saveTimer = null;
      }
      const pending = this.pendingSession;
      const pendingRevision = this.pendingRevision;
      if (pending) {
        this.pendingSession = null;
        this.memorySession = pending;
        await this.enqueueWrite(() => this.writeSession(pending, pendingRevision));
        continue;
      }
      const tail = this.writeTail;
      await tail;
      if (this.pendingSession || this.saveTimer || this.writeTail !== tail) continue;
      if (this.writeFailed && this.failedRevision === this.revision) {
        if (retriedRevision === this.revision) throw this.lastWriteError;
        retriedRevision = this.revision;
        const retryRevision = this.revision;
        const retrySession = this.unsavedSession;
        const retryClear = this.clearFailed;
        await this.enqueueWrite(() => this.retryCurrentMutation(retryRevision, retrySession, retryClear));
        continue;
      }
      break;
    }
    this.assertUsable();
    return this.memorySession ? copySession(this.memorySession) : null;
  }

  async loadSharedGameSession(gameId?: string): Promise<SharedGameSession | null> {
    for (;;) {
      this.assertUsable();
      const known = this.knownSession(gameId);
      if (known !== undefined) return known;
      if (this.writeQueued()) {
        const tail = this.writeTail;
        await tail;
        continue;
      }
      if (this.currentMutationFailed()) {
        if (this.clearFailed || !this.unsavedSession) return null;
        if (gameId && this.unsavedSession.gameId !== gameId) return null;
        return copySession(this.unsavedSession);
      }
      if (this.pendingSession || this.saveTimer) {
        const pending = this.pendingSession;
        const pendingRevision = this.pendingRevision;
        if (this.saveTimer) {
          clearTimeout(this.saveTimer);
          this.saveTimer = null;
        }
        this.pendingSession = null;
        if (pending) {
          this.memorySession = pending;
          await this.enqueueWrite(() => this.writeSession(pending, pendingRevision));
        }
        continue;
      }

      const revisionAtStart = this.revision;
      const memoryAtStart = this.memorySession;
      const result = await loadStoredJson<SharedGameSession | null>(
        this.storage,
        SHARED_GAME_SESSION_STORAGE_KEY,
        null,
        validateSharedGameSession,
      );
      this.assertUsable();
      if (
        this.revision !== revisionAtStart ||
        this.memorySession !== memoryAtStart ||
        this.writeQueued() ||
        this.currentMutationFailed()
      ) {
        continue;
      }

      if (result.status !== 'ok' || !result.value) {
        return null;
      }

      this.memorySession = result.value;
      const loaded = this.knownSession(gameId);
      return loaded === undefined ? null : loaded;
    }
  }

  peekSharedGameSession(gameId?: string): SharedGameSession | null {
    this.assertUsable();
    const known = this.knownSession(gameId);
    return known === undefined ? null : known;
  }

  async clearSharedGameSession(): Promise<void> {
    this.assertUsable();
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const revision = this.nextRevision();
    this.pendingSession = null;
    this.unsavedSession = null;
    this.memorySession = null;
    this.clearFailed = false;
    await this.enqueueWrite(() => this.removeSession(revision));
  }

  saveSharedReaderPosition(
    position: Omit<SharedReaderPosition, 'updatedAt'>,
  ): SharedReaderPosition {
    this.assertUsable();
    const updatedAt = Date.now();
    if (this.memorySession && this.memorySession.gameId === position.gameId) {
      const next: SharedGameSession = {
        ...this.memorySession,
        currentNodeId: position.nodeId,
        activeLineNodeIds:
          position.activeLineNodeIds ?? this.memorySession.activeLineNodeIds,
        boardFlipped: position.boardFlipped,
        updatedAt,
      };
      this.scheduleSaveSharedGameSession(next);
      return positionFromSession(next);
    }

    if (this.memorySession == null) {
      this.memorySession = {
        version: SHARED_GAME_SESSION_VERSION,
        gameId: position.gameId,
        game: {
          id: position.gameId,
          headers: {},
          initialFen: position.fen,
          moves: [],
          nodesById: {},
          rootIds: [],
          hasVariations: false,
        },
        currentNodeId: position.nodeId,
        activeLineNodeIds: position.activeLineNodeIds ?? [],
        boardFlipped: position.boardFlipped,
        explorationOriginNodeId: null,
        updatedAt,
      };
    }
    return {
      ...position,
      updatedAt,
    };
  }

  loadSharedReaderPosition(gameId?: string): SharedReaderPosition | null {
    const session = this.peekSharedGameSession(gameId);
    if (!session) return null;
    return positionFromSession(session);
  }

  clearSharedReaderPosition(): void {
    this.assertUsable();
    this.memorySession = null;
    this.pendingSession = null;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  }
}

const historicalSharedGameSession = new SharedGameSessionStore();

function liveSharedGameSession(): SharedGameSessionStore {
  return resolvePrivateStore(historicalSharedGameSession, 'sharedGameSession');
}

function sharedGameSessionClosed(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.message === 'sqlitepreview_stale_session' || error.message === 'sqlitepreview_restore_in_progress';
}

/** Autosave and analyzer persistence ignore a close already in progress. */
export function reportSharedGameSessionFailure(error: unknown): void {
  if (sharedGameSessionClosed(error)) return;
  console.error(error);
}

/** Capture the reader store that is live when the screen opens. */
export function captureSharedGameSessionStore(): SharedGameSessionStore {
  return liveSharedGameSession();
}

/**
 * Unmount flush stays on the store captured at open.
 * Expected retirement is silent. Any other failure is reported.
 */
export function flushSharedGameSessionOnUnmount(store: SharedGameSessionStore): void {
  const report = (error: unknown) => {
    reportSharedGameSessionFailure(error);
  };
  try {
    void store.flushSharedGameSession().catch(report);
  } catch (error) {
    report(error);
  }
}

/** Test helper — inject memory storage and reset caches. */
export function __setSharedGameSessionStorageForTests(
  next: KeyValueStorage,
  options?: { debounceMs?: number },
): void {
  historicalSharedGameSession.replaceStorageForTests(next, options);
}

export function __resetSharedGameSessionForTests(): void {
  historicalSharedGameSession.resetForTests();
}

export async function saveSharedGameSession(
  input: SharedGameSessionInput,
): Promise<SharedGameSession> {
  return liveSharedGameSession().saveSharedGameSession(input);
}

export function scheduleSaveSharedGameSession(
  input: SharedGameSessionInput,
): SharedGameSession {
  return liveSharedGameSession().scheduleSaveSharedGameSession(input);
}

export async function flushSharedGameSession(): Promise<SharedGameSession | null> {
  return liveSharedGameSession().flushSharedGameSession();
}

export async function loadSharedGameSession(
  gameId?: string,
): Promise<SharedGameSession | null> {
  return liveSharedGameSession().loadSharedGameSession(gameId);
}

export function peekSharedGameSession(
  gameId?: string,
): SharedGameSession | null {
  return liveSharedGameSession().peekSharedGameSession(gameId);
}

export async function clearSharedGameSession(): Promise<void> {
  return liveSharedGameSession().clearSharedGameSession();
}

export function saveSharedReaderPosition(
  position: Omit<SharedReaderPosition, 'updatedAt'>,
): SharedReaderPosition {
  return liveSharedGameSession().saveSharedReaderPosition(position);
}

export function loadSharedReaderPosition(
  gameId?: string,
): SharedReaderPosition | null {
  return liveSharedGameSession().loadSharedReaderPosition(gameId);
}

export function clearSharedReaderPosition(): void {
  liveSharedGameSession().clearSharedReaderPosition();
}
