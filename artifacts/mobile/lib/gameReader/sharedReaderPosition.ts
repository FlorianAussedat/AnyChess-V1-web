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
 * On SQLite Essai, each owner session owns one instance. The instance keeps
 * a logical value, a durable confirmation, one FIFO of immutable commands,
 * and a replaceable deferred intention. The debounce timer only submits that
 * intention. Reads answer from the known logical value and never wait for
 * the timer.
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

function snapshotSession(session: SharedGameSession): SharedGameSession {
  return structuredClone(session);
}

function toSession(input: SharedGameSessionInput): SharedGameSession {
  return snapshotSession({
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
  });
}

function writeFailure(error: unknown): unknown {
  return error ?? new Error('shared_game_session_write_failed');
}

type LogicalState =
  | { kind: 'unknown' }
  | { kind: 'absent'; revision: number }
  | { kind: 'present'; revision: number; session: SharedGameSession };

type DurableState =
  | { kind: 'unknown' }
  | { kind: 'absent'; revision: number }
  | { kind: 'present'; revision: number; session: SharedGameSession };

type SessionLifecycle = 'active' | 'closing' | 'retired';

type ReaderCommand = {
  revision: number;
  generation: number;
  kind: 'save' | 'clear';
  session: SharedGameSession | null;
  retry: boolean;
};

type DeferredIntent = {
  revision: number;
  generation: number;
  session: SharedGameSession;
};

type WriteFailure = {
  revision: number;
  generation: number;
  kind: 'save' | 'clear';
  cause: unknown;
};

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
    activeLineNodeIds: [...session.activeLineNodeIds],
    updatedAt: session.updatedAt,
  };
}

/**
 * One reader session.
 * Logical state is the last requested value. Durable state is the last
 * confirmed write. Deferred intent is not a queued command until the timer
 * or a flush admits it. Reads never wait for that timer.
 */
export class SharedGameSessionStore {
  private storage: KeyValueStorage;
  private logical: LogicalState = { kind: 'unknown' };
  private durable: DurableState = { kind: 'unknown' };
  private deferred: DeferredIntent | null = null;
  private failure: WriteFailure | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private debounceMs = SHARED_GAME_SESSION_DEBOUNCE_MS;
  private lifecycle: SessionLifecycle = 'active';
  private generation = 1;
  private revision = 0;
  private lastAdmissibleRevision = 0;
  private writeTail: Promise<void> = Promise.resolve();
  private queued = 0;

  constructor(storage: KeyValueStorage = defaultKeyValueStorage) {
    this.storage = storage;
  }

  /** Freeze new reader mutations. Flush may still drain the admitted revision. */
  beginClosing(): void {
    this.assertNotRetired();
    if (this.lifecycle === 'closing') return;
    this.lifecycle = 'closing';
    this.lastAdmissibleRevision = this.revision;
  }

  /** Reopen the store when a close flush fails before the session is sealed. */
  cancelClosing(): void {
    if (this.lifecycle === 'closing') this.lifecycle = 'active';
  }

  /** Drop timer and logical state. Later calls on this instance refuse. */
  retire(): void {
    this.lifecycle = 'retired';
    this.generation += 1;
    this.logical = { kind: 'unknown' };
    this.durable = { kind: 'unknown' };
    this.deferred = null;
    this.failure = null;
    this.clearTimer();
  }

  /** Test helper — inject memory storage and reset caches. */
  replaceStorageForTests(next: KeyValueStorage, options?: { debounceMs?: number }): void {
    this.storage = next;
    if (options?.debounceMs != null) this.debounceMs = options.debounceMs;
    this.resetSessionState();
  }

  resetForTests(): void {
    this.resetSessionState();
    this.storage = defaultKeyValueStorage;
    this.debounceMs = SHARED_GAME_SESSION_DEBOUNCE_MS;
  }

  private resetSessionState(): void {
    this.lifecycle = 'active';
    this.generation += 1;
    this.revision = 0;
    this.lastAdmissibleRevision = 0;
    this.logical = { kind: 'unknown' };
    this.durable = { kind: 'unknown' };
    this.deferred = null;
    this.failure = null;
    this.queued = 0;
    this.writeTail = Promise.resolve();
    this.clearTimer();
  }

  private clearTimer(): void {
    if (!this.saveTimer) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
  }

  private assertNotRetired(): void {
    if (this.lifecycle === 'retired') throw new Error('sqlitepreview_stale_session');
  }

  private assertMutable(): void {
    this.assertNotRetired();
    if (this.lifecycle === 'closing') throw new Error('sqlitepreview_restore_in_progress');
  }

  private nextRevision(): number {
    this.revision += 1;
    return this.revision;
  }

  private logicalRevision(): number {
    return this.logical.kind === 'unknown' ? 0 : this.logical.revision;
  }

  private knownSession(gameId?: string): SharedGameSession | null | undefined {
    if (this.logical.kind === 'unknown') return undefined;
    if (this.logical.kind === 'absent') return null;
    if (gameId && this.logical.session.gameId !== gameId) return null;
    return snapshotSession(this.logical.session);
  }

  private currentFailure(): WriteFailure | null {
    if (!this.failure) return null;
    if (this.failure.generation !== this.generation) return null;
    if (this.failure.revision !== this.logicalRevision()) return null;
    return this.failure;
  }

  private markDurable(command: ReaderCommand): void {
    if (command.generation !== this.generation) return;
    if (command.revision !== this.logicalRevision()) return;
    this.durable = command.kind === 'clear' || !command.session
      ? { kind: 'absent', revision: command.revision }
      : { kind: 'present', revision: command.revision, session: command.session };
    this.failure = null;
  }

  private markFailed(command: ReaderCommand, error: unknown): void {
    if (command.generation !== this.generation) return;
    if (command.revision !== this.logicalRevision()) return;
    this.failure = {
      revision: command.revision,
      generation: command.generation,
      kind: command.kind,
      cause: writeFailure(error),
    };
  }

  private async execute(command: ReaderCommand): Promise<void> {
    this.assertNotRetired();
    if (command.generation !== this.generation) throw new Error('sqlitepreview_stale_session');
    if (command.retry && command.revision !== this.logicalRevision()) return;
    try {
      if (command.kind === 'clear' || !command.session) {
        await this.storage.removeItem(SHARED_GAME_SESSION_STORAGE_KEY);
      } else {
        await this.storage.setItem(SHARED_GAME_SESSION_STORAGE_KEY, JSON.stringify(command.session));
      }
      this.markDurable(command);
    } catch (error) {
      this.markFailed(command, error);
      throw writeFailure(error);
    }
    this.assertNotRetired();
  }

  /** Admit one immutable command. The timer is not part of this queue. */
  private enqueue(command: ReaderCommand): Promise<void> {
    this.queued += 1;
    const flight = this.writeTail.then(() => this.execute(command));
    this.writeTail = flight.then(
      () => {
        this.queued = Math.max(0, this.queued - 1);
      },
      () => {
        this.queued = Math.max(0, this.queued - 1);
      },
    );
    return flight;
  }

  private admitDeferred(): Promise<void> | null {
    const intent = this.deferred;
    if (!intent) return null;
    if (intent.generation !== this.generation) {
      this.deferred = null;
      return null;
    }
    if (this.lifecycle === 'closing' && intent.revision > this.lastAdmissibleRevision) {
      this.deferred = null;
      return null;
    }
    this.deferred = null;
    this.clearTimer();
    return this.enqueue({
      revision: intent.revision,
      generation: intent.generation,
      kind: 'save',
      session: intent.session,
      retry: false,
    });
  }

  async saveSharedGameSession(input: SharedGameSessionInput): Promise<SharedGameSession> {
    this.assertMutable();
    const session = toSession(input);
    const revision = this.nextRevision();
    this.clearTimer();
    this.deferred = null;
    this.logical = { kind: 'present', revision, session };
    await this.enqueue({
      revision,
      generation: this.generation,
      kind: 'save',
      session,
      retry: false,
    });
    return snapshotSession(session);
  }

  scheduleSaveSharedGameSession(input: SharedGameSessionInput): SharedGameSession {
    this.assertMutable();
    const session = toSession(input);
    const revision = this.nextRevision();
    this.logical = { kind: 'present', revision, session };
    this.deferred = { revision, generation: this.generation, session };
    this.clearTimer();
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      if (this.lifecycle === 'retired') return;
      const admitted = this.admitDeferred();
      if (admitted) void admitted.catch((error) => console.error(error));
    }, this.debounceMs);
    return snapshotSession(session);
  }

  private flushTarget(): number {
    return this.lifecycle === 'closing' ? this.lastAdmissibleRevision : this.revision;
  }

  async flushSharedGameSession(): Promise<SharedGameSession | null> {
    this.assertNotRetired();
    let retriedRevision = 0;
    for (;;) {
      const target = this.flushTarget();
      if (this.deferred && this.deferred.revision <= target) {
        const admitted = this.admitDeferred();
        if (admitted) await admitted;
        continue;
      }
      const tail = this.writeTail;
      await tail;
      if (this.queued > 0 || this.writeTail !== tail) continue;
      const latest = this.flushTarget();
      if (this.deferred && this.deferred.revision <= latest) continue;
      if (latest !== target) continue;
      const failure = this.currentFailure();
      if (failure && failure.revision <= latest) {
        if (retriedRevision === failure.revision) throw failure.cause;
        retriedRevision = failure.revision;
        const session = this.logical.kind === 'present' ? snapshotSession(this.logical.session) : null;
        await this.enqueue({
          revision: failure.revision,
          generation: this.generation,
          kind: failure.kind,
          session,
          retry: true,
        });
        continue;
      }
      break;
    }
    this.assertNotRetired();
    if (this.logical.kind !== 'present') return null;
    return snapshotSession(this.logical.session);
  }

  async loadSharedGameSession(gameId?: string): Promise<SharedGameSession | null> {
    for (;;) {
      this.assertNotRetired();
      const known = this.knownSession(gameId);
      if (known !== undefined) return known;
      if (this.queued > 0) {
        const tail = this.writeTail;
        await tail;
        continue;
      }
      if (this.currentFailure()) return null;

      const generationAtStart = this.generation;
      const revisionAtStart = this.revision;
      const result = await loadStoredJson<SharedGameSession | null>(
        this.storage,
        SHARED_GAME_SESSION_STORAGE_KEY,
        null,
        validateSharedGameSession,
      );
      this.assertNotRetired();
      if (
        this.generation !== generationAtStart ||
        this.revision !== revisionAtStart ||
        this.logical.kind !== 'unknown' ||
        this.queued > 0
      ) {
        continue;
      }

      if (result.status !== 'ok' || !result.value) {
        this.logical = { kind: 'absent', revision: this.revision };
        this.durable = { kind: 'absent', revision: this.revision };
        return null;
      }

      const session = snapshotSession(result.value);
      this.logical = { kind: 'present', revision: this.revision, session };
      this.durable = { kind: 'present', revision: this.revision, session };
      const loaded = this.knownSession(gameId);
      return loaded === undefined ? null : loaded;
    }
  }

  peekSharedGameSession(gameId?: string): SharedGameSession | null {
    this.assertNotRetired();
    const known = this.knownSession(gameId);
    return known === undefined ? null : known;
  }

  async clearSharedGameSession(): Promise<void> {
    this.assertMutable();
    const revision = this.nextRevision();
    this.clearTimer();
    this.deferred = null;
    this.logical = { kind: 'absent', revision };
    await this.enqueue({
      revision,
      generation: this.generation,
      kind: 'clear',
      session: null,
      retry: false,
    });
  }

  saveSharedReaderPosition(
    position: Omit<SharedReaderPosition, 'updatedAt'>,
  ): SharedReaderPosition {
    this.assertMutable();
    const updatedAt = Date.now();
    if (this.logical.kind === 'present' && this.logical.session.gameId === position.gameId) {
      const next = snapshotSession({
        ...this.logical.session,
        currentNodeId: position.nodeId,
        activeLineNodeIds:
          position.activeLineNodeIds ?? this.logical.session.activeLineNodeIds,
        boardFlipped: position.boardFlipped,
        updatedAt,
      });
      this.scheduleSaveSharedGameSession(next);
      return positionFromSession(next);
    }

    if (this.logical.kind !== 'present') {
      const revision = this.nextRevision();
      this.logical = {
        kind: 'present',
        revision,
        session: snapshotSession({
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
        }),
      };
    }
    return {
      ...position,
      activeLineNodeIds: position.activeLineNodeIds ? [...position.activeLineNodeIds] : undefined,
      updatedAt,
    };
  }

  loadSharedReaderPosition(gameId?: string): SharedReaderPosition | null {
    const session = this.peekSharedGameSession(gameId);
    if (!session) return null;
    return positionFromSession(session);
  }

  clearSharedReaderPosition(): void {
    this.assertMutable();
    this.logical = { kind: 'unknown' };
    this.deferred = null;
    this.clearTimer();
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
