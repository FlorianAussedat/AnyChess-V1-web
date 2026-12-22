import { matchesLibraryPick } from './display.ts';
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import type { GameSearchFilter, PageRequest } from './sqlite/types.ts';
import type { openPublishedStore } from './sqlite/publishedStore.ts';
/**
 * Persistent Game Library store (dedicated versioned key).
 * v2 adds folders/subfolders; v1 snapshots migrate automatically.
 */
import { privateCacheMatches, privateDataScope } from '../privateDataScope.ts';
import { privateStoreFacade } from '../sqlitePreview/privateStoreRegistry.ts';
import { mergeDocumentPayload } from '../cloud/mergeDocuments.ts';
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import {
  parseStoredJson,
  quarantineCorruptValue,
} from '../storage/safeParse.ts';
import { displayNameFromFilename } from './displayNameFromFilename.ts';
import {
  collectDescendantFolderIds,
  emptyGameLibrarySnapshotV2,
  migrateGameLibrarySnapshot,
  newLibraryFolderId,
} from './folders.ts';
import {
  ensureUnfiledGameFolderInSnapshot,
  isUnfiledGameFolder,
  UNFILED_GAME_FOLDER_ID,
} from './unfiledFolder.ts';
import { importPgnGames } from './importPgnGames.ts';
import { indexPgnGamesLight } from './indexPgnGamesLight.ts';
import { importSelectedPgnGames } from './importSelectedPgnGames.ts';
import type { PgnGameIndexEntry } from './indexPgnGamesLight.ts';
import type {
  GameLibraryFolder,
  GameLibrarySnapshot,
  ImportedChessGame,
  ImportPgnResult,
} from './types.ts';
import { tMsg } from '../i18n/tMsg.ts';
import { prunePgnCommentFile, scheduleImportedPgnComments } from '../pgnComments/schedule.ts';

export const GAME_LIBRARY_STORAGE_KEY = StorageKeys.gameLibrary.key;

export type GameLibraryLoadFailure = 'corrupt' | 'read_failed';

/** Thrown when the on-disk library cannot be treated as a valid snapshot. */
export class GameLibraryUnreadableError extends Error {
  readonly code: GameLibraryLoadFailure;
  readonly reason?: 'invalid_json' | 'validation_failed';

  constructor(
    code: GameLibraryLoadFailure,
    options?: { reason?: 'invalid_json' | 'validation_failed'; cause?: unknown },
  ) {
    super(
      code === 'corrupt'
        ? 'Game library storage is corrupt.'
        : 'Game library storage could not be read.',
    );
    this.name = 'GameLibraryUnreadableError';
    this.code = code;
    this.reason = options?.reason;
    if (options?.cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = options.cause;
    }
  }
}

export function emptyGameLibrarySnapshot(): GameLibrarySnapshot {
  return emptyGameLibrarySnapshotV2();
}

export function validateGameLibrarySnapshot(
  raw: unknown,
): GameLibrarySnapshot | null {
  const migrated = migrateGameLibrarySnapshot(raw);
  if (!migrated) return null;
  // Strip durable "Analysée" flags — analysis lives in session memory only.
  for (const game of migrated.games) {
    if (game.analysis) delete game.analysis;
  }
  return migrated;
}

export class GameLibraryStore {
  private published?: Awaited<ReturnType<typeof openPublishedStore>>;
  private session?: import('./sqlite/publishedStore.ts').LibraryContinuity;
  private resumeOnly = false;

  private refuseResumeConsumer() {
    if (this.resumeOnly && !this.published) throw Error('consumer_suspended');
  }

  /** Exercise the real store against a published, isolated 02C generation only. */
  static async forPublishedFixture(db: OpeningsSqlDatabase, owner: string, kv: KeyValueStorage) {
    const { assertLibraryContinuity, openPublishedStore } = await import('./sqlite/publishedStore.ts');
    const store = new GameLibraryStore(kv);
    store.published = await openPublishedStore(db, owner, kv);
    store.session = await db.withTransaction((tx) => assertLibraryContinuity(tx, owner, kv));
    return store;
  }

  private rehearsal?: import('./sqlite/workspaceRecovery.ts').RecoveryPort;

  static async forWorkspaceRehearsal(port: import('./sqlite/workspaceRecovery.ts').RecoveryPort) {
    const { rehearsalKind } = await import('./sqlite/isolatedRuntime.ts');
    rehearsalKind(port.kv);
    const store = await this.forPublishedFixture(port.db, port.owner, port.kv);
    store.rehearsal = port;
    return store;
  }

  /** Real Preview published library — no Rehearsal runtime, no synthetic seal. */
  static async forPublishedPreview(port: import('./sqlite/workspaceRecovery.ts').RecoveryPort) {
    const { isPreviewPublishedLibraryRuntime } = await import('./sqlite/publishedAdmission.ts');
    if (!isPreviewPublishedLibraryRuntime()) throw Error('synthetic_only');
    const store = await this.forPublishedFixture(port.db, port.owner, port.kv);
    store.rehearsal = port;
    return store;
  }

  /**
   * Resume coordinator after a complete restart. Does not open consumer admission.
   * The journal continuity must still match the live library.
   */
  static async forImportResume(port: import('./sqlite/workspaceRecovery.ts').RecoveryPort) {
    const { publishedWorkspaceKind } = await import('./sqlite/publishedAdmission.ts');
    publishedWorkspaceKind(port.kv);
    const { readOpenImportJournal } = await import('./sqlite/importRecovery.ts');
    const journal = await port.db.withTransaction((tx) => readOpenImportJournal(tx, port.owner));
    if (!journal) throw Error('import_idle');
    const { assertLibraryContinuity } = await import('./sqlite/publishedStore.ts');
    const session = await port.db.withTransaction((tx) =>
      assertLibraryContinuity(tx, port.owner, port.kv),
    );
    if (
      session.route.epoch !== journal.epoch ||
      session.route.generation !== journal.generation ||
      session.route.lock !== journal.lock ||
      session.identity !== journal.identity
    )
      throw Error('stale_library');
    const store = new GameLibraryStore(port.kv);
    store.rehearsal = port;
    store.session = session;
    store.resumeOnly = true;
    return store;
  }

  private async editPublished(edit: import('./sqlite/rehearsalEdits.ts').Edit) {
    const port = this.rehearsal;
    // Workspace port + session are enough: discardCachedSnapshot may clear the
    // published handle so Lot 03 cold verify can reopen it, but journaled
    // mutations (including resume after a view-epoch cut) must still run.
    if (!port || !this.session) throw Error('consumer_suspended');
    const epoch = this.viewEpoch;
    const session = this.session;
    const { applyRehearsalEdit } = await import('./sqlite/rehearsalEdits.ts');
    // View epoch only. Continuity stays the session captured at open, not the live route.
    // Consumer admission stays on the published store and does not gate this import.
    const result = await applyRehearsalEdit(
      port,
      edit,
      async () => {
        if (epoch !== this.viewEpoch) throw Error('stale_library');
      },
      session,
    );
    const { assertLibraryContinuity, openPublishedStore } = await import('./sqlite/publishedStore.ts');
    const live = await port.db.withTransaction((tx) =>
      assertLibraryContinuity(tx, port.owner, port.kv, session),
    );
    if (epoch !== this.viewEpoch || live.route.epoch !== result.epoch || live.route.generation !== String(result.generation))
      throw Error('stale_library');
    this.published?.retire();
    this.viewEpoch++;
    this.resumeOnly = false;
    this.published = await openPublishedStore(port.db, port.owner, port.kv);
    return result;
  }

  async searchPage(filter: GameSearchFilter, page: PageRequest) {
    if (!this.published) throw Error('consumer_suspended');
    return this.published.page(filter, page);
  }

  private viewEpoch = 0;

  /** Capture before starting asynchronous work, including reads of a shared reader session. */
  capturePresentation() {
    const epoch = this.viewEpoch;
    return async (commit: () => void) => {
      const present = () => {
        if (epoch !== this.viewEpoch) throw Error('stale_library');
        commit();
      };
      if (this.published) await this.published.present(present);
      else present();
    };
  }

  private cache: GameLibrarySnapshot | null = null;
  private cacheScope = 0;
  private baseline: string | null = null;
  /** Set when a read is invalid; never treat that as a durable empty snapshot. */
  private loadError: GameLibraryUnreadableError | null = null;
  private readonly storage: KeyValueStorage;

  constructor(storage: KeyValueStorage = defaultKeyValueStorage) {
    this.storage = storage;
  }

  getLastLoadError(): GameLibraryUnreadableError | null {
    return this.loadError;
  }

  isUnreadable(): boolean {
    return this.loadError != null;
  }

  /**
   * Drop cached snapshot so the next getSnapshot() / getGame() re-reads storage.
   * With a workspace port, clear the handle so ensurePublishedHandle reopens it
   * for Lot 03 cold verify. Without a port, keep the retired handle so reads
   * stay fail-closed (`stale_library`) instead of falling back to KV.
   */
  discardCachedSnapshot(): void {
    this.viewEpoch++;
    this.published?.retire();
    if (this.rehearsal) this.published = undefined;
    this.cache = null;
    this.cacheScope = -1;
    this.baseline = null;
    this.loadError = null;
  }

  /** Re-open the published handle after discard/retire (workspace port required). */
  async ensurePublishedHandle(): Promise<void> {
    if (!this.rehearsal || this.published) return;
    const { openPublishedStore } = await import('./sqlite/publishedStore.ts');
    this.published = await openPublishedStore(
      this.rehearsal.db,
      this.rehearsal.owner,
      this.rehearsal.kv,
    );
  }

  async libraryCounts(): Promise<{ games: number; folders: number; deleted: number }> {
    const epoch = this.viewEpoch;
    await this.ensurePublishedHandle();
    if (epoch !== this.viewEpoch) throw Error('stale_library');
    if (this.published) {
      const counts = await this.published.count();
      return { games: counts.games, folders: counts.folders, deleted: counts.deleted };
    }
    const snap = await this.getSnapshot();
    return {
      games: snap.games.length,
      folders: snap.folders.length,
      deleted: snap.syncDeletedIds?.length ?? 0,
    };
  }

  async getSnapshot(): Promise<GameLibrarySnapshot> {
    this.refuseResumeConsumer();
    const epoch = this.viewEpoch;
    await this.ensurePublishedHandle();
    if (epoch !== this.viewEpoch) throw Error('stale_library');
    if (this.published) return this.published.snapshot();
    let raw: string | null;
    try {
      raw = await this.storage.getItem(GAME_LIBRARY_STORAGE_KEY);
      if (epoch !== this.viewEpoch) throw Error('stale_library');
      if (this.cache && privateCacheMatches(this.cacheScope) && !this.loadError && raw === this.baseline) {
        return this.cache;
      }
      this.baseline = raw;
    } catch (cause) {
      if (epoch !== this.viewEpoch) throw Error('stale_library');
      this.cache = null;
      this.loadError = new GameLibraryUnreadableError('read_failed', { cause });
      throw this.loadError;
    }

    const result = parseStoredJson(
      raw,
      emptyGameLibrarySnapshot(),
      validateGameLibrarySnapshot,
    );

    if (result.status === 'missing') {
      this.loadError = null;
      this.cache = emptyGameLibrarySnapshot();
      this.cache = await this.ensureUnfiledFolder(this.cache);
      this.cacheScope = privateDataScope();
      return this.cache;
    }

    if (result.status === 'corrupt') {
      this.cache = null;
      if (result.raw != null && result.reason) {
        await quarantineCorruptValue(
          this.storage,
          GAME_LIBRARY_STORAGE_KEY,
          result.raw,
          result.reason,
        );
      }
      this.loadError = new GameLibraryUnreadableError('corrupt', {
        reason: result.reason,
      });
      throw this.loadError;
    }

    this.loadError = null;
    this.cache = result.value;
    this.cache = await this.ensureUnfiledFolder(this.cache);
    this.cacheScope = privateDataScope();
    // Persist migration if we upgraded from v1.
    if (result.raw) {
      try {
        const original = JSON.parse(result.raw) as { version?: number };
        if (original.version === 1) {
          await this.persist(result.value);
        }
      } catch (err) {
        if (err instanceof GameLibraryUnreadableError) throw err;
        // Version peek failed; in-memory v2 snapshot is still valid.
      }
    }
    return this.cache;
  }

  private async persist(
    next: GameLibrarySnapshot,
  ): Promise<GameLibrarySnapshot> {
    if (this.published) throw Error('consumer_suspended');
    if (this.loadError) {
      throw this.loadError;
    }
    let written = JSON.stringify(next);
    const update = (live: string | null) => {
      written = live !== this.baseline ? mergeDocumentPayload(GAME_LIBRARY_STORAGE_KEY, written, live)! : written;
      return written;
    };
    if (this.storage.updateItem) await this.storage.updateItem(GAME_LIBRARY_STORAGE_KEY, update);
    else await this.storage.setItem(GAME_LIBRARY_STORAGE_KEY, update(await this.storage.getItem(GAME_LIBRARY_STORAGE_KEY)));
    this.baseline = written;
    next = JSON.parse(written) as GameLibrarySnapshot;
    this.cache = next;
    this.cacheScope = privateDataScope();
    return next;
  }

  async ensureUnfiledFolder(
    snap?: GameLibrarySnapshot,
  ): Promise<GameLibrarySnapshot> {
    if (this.published) throw Error('consumer_suspended');
    const current = snap ?? (this.cache && !this.loadError ? this.cache : await this.getSnapshot());
    const ensured = ensureUnfiledGameFolderInSnapshot(current.folders);
    const unfiledId = ensured.unfiled.id;
    let gamesChanged = false;
    const games = current.games.map((game) => {
      if (game.folderId != null) return game;
      gamesChanged = true;
      return { ...game, folderId: unfiledId };
    });
    if (!ensured.changed && !gamesChanged) return current;
    return this.persist({
      ...current,
      folders: ensured.folders,
      games,
    });
  }

  async getUnfiledFolderId(): Promise<string> {
    if (this.rehearsal) {
      await this.ensurePublishedHandle();
      const existing = await this.published?.folder(UNFILED_GAME_FOLDER_ID);
      if (existing) return existing.id;
      return (await this.editPublished({ kind: 'unfiled' })).id;
    }
    const snap = await this.ensureUnfiledFolder();
    return snap.folders.find((f) => isUnfiledGameFolder(f))?.id ?? UNFILED_GAME_FOLDER_ID;
  }

  async listGames(folderId?: string | null): Promise<ImportedChessGame[]> {
    const snap = await this.getSnapshot();
    return this.gamesIn(snap, folderId);
  }

  private gamesIn(snap: GameLibrarySnapshot, target?: string | null) {
    const games =
      target === undefined
        ? snap.games
        : snap.games.filter((g) => (g.folderId ?? null) === target);
    return [...games].sort(
      (a, b) => (b.source.importedAt ?? 0) - (a.source.importedAt ?? 0),
    );
  }

  async listFolders(parentId: string | null = null): Promise<GameLibraryFolder[]> {
    const snap = await this.getSnapshot();
    return this.foldersIn(snap, parentId);
  }

  get supportsDocumentEdits() {
    return !this.published || !!this.rehearsal;
  }

  /**
   * True when the live library is (or will reopen as) the published SQLite
   * generation. Remains true after discardCachedSnapshot while a workspace
   * port is attached so Lot 03 cold verify keeps the sqlite backend label.
   */
  get isPublishedSqlite() {
    return !!this.published || !!this.rehearsal;
  }

  async browse(folderId: string | null | undefined, cursor: string | null, query = '') {
    if (this.published) {
      const page = await this.published.browse(folderId, cursor, query);
      const allFolders =
        this.rehearsal && folderId !== undefined ? await this.published.moveTargets() : [];
      return { ...page, allFolders };
    }
    const snap = await this.getSnapshot();
    const offset = Number(cursor ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0) throw Error('page_cursor_invalid');
    const rows = this.gamesIn(snap, folderId);
    const matches = query ? rows.filter((game) => matchesLibraryPick(game, query)) : rows;
    return {
      folders: folderId === undefined || cursor ? [] : this.foldersIn(snap, folderId),
      allFolders: snap.folders,
      games: matches.slice(offset, offset + 25),
      nextCursor: matches.length > offset + 25 ? String(offset + 25) : null,
    };
  }

  async readFolderView(folderId: string | null) {
    const snap = await this.getSnapshot();
    return {
      folders: this.foldersIn(snap, folderId),
      games: this.gamesIn(snap, folderId),
      allFolders: snap.folders,
    };
  }

  private foldersIn(snap: GameLibrarySnapshot, parentId: string | null) {
    return snap.folders
      .filter((f) => (f.parentId ?? null) === parentId)
      .sort((a, b) => {
        if (isUnfiledGameFolder(a) && !isUnfiledGameFolder(b)) return -1;
        if (!isUnfiledGameFolder(a) && isUnfiledGameFolder(b)) return 1;
        return a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' });
      });
  }

  async getGame(id: string): Promise<ImportedChessGame | null> {
    this.refuseResumeConsumer();
    const epoch = this.viewEpoch;
    await this.ensurePublishedHandle();
    if (epoch !== this.viewEpoch) throw Error('stale_library');
    if (this.published) return this.published.game(id);
    const snap = await this.getSnapshot();
    return snap.games.find((g) => g.id === id) ?? null;
  }

  async getFolder(id: string): Promise<GameLibraryFolder | null> {
    this.refuseResumeConsumer();
    if (this.published) return this.published.folder(id);
    const snap = await this.getSnapshot();
    return snap.folders.find((f) => f.id === id) ?? null;
  }

  async createFolder(name: string, parentId: string | null = null): Promise<GameLibraryFolder> {
    if (this.published || this.rehearsal) {
      const { id } = await this.editPublished({ kind: 'createFolder', name, parentId });
      const folder = await this.published!.folder(id);
      if (!folder) throw Error('folder_missing');
      return folder;
    }
    const snap = await this.getSnapshot();
    const trimmed = name.trim();
    if (!trimmed) throw new Error(tMsg('errors.folderEmptyName'));
    if (parentId && !snap.folders.some((f) => f.id === parentId)) {
      throw new Error(tMsg('errors.folderParentMissing'));
    }
    const now = Date.now();
    const folder: GameLibraryFolder = {
      id: newLibraryFolderId(),
      name: trimmed,
      parentId,
      createdAt: now,
      updatedAt: now,
    };
    return (
      await this.persist({
        ...snap,
        folders: [...snap.folders, folder],
      })
    ).folders.find((f) => f.id === folder.id)!;
  }

  async renameFolder(id: string, name: string): Promise<GameLibraryFolder | null> {
    if (this.published || this.rehearsal) {
      await this.editPublished({ kind: 'renameFolder', id, name });
      return this.published!.folder(id);
    }
    const snap = await this.getSnapshot();
    const current = snap.folders.find((f) => f.id === id);
    if (!current || isUnfiledGameFolder(current)) return null;
    const trimmed = name.trim();
    if (!trimmed) return null;
    const folders = snap.folders.map((f) =>
      f.id === id ? { ...f, name: trimmed, updatedAt: Date.now() } : f,
    );
    await this.persist({ ...snap, folders });
    return folders.find((f) => f.id === id) ?? null;
  }

  async deleteFolder(
    id: string,
    options?: { deleteContents?: boolean },
  ): Promise<GameLibrarySnapshot> {
    if (this.published || this.rehearsal) {
      await this.editPublished({
        kind: 'deleteFolder',
        id,
        contents: options?.deleteContents !== false,
      });
      // Full snapshot may refuse large corpora; return a typed empty marker for callers
      // that only need confirmation. Prefer getSnapshot when under budget.
      try {
        return await this.getSnapshot();
      } catch {
        return { version: 2, folders: [], games: [], syncDeletedIds: [id] };
      }
    }
    const snap = await this.getSnapshot();
    const target = snap.folders.find((f) => f.id === id);
    if (target && isUnfiledGameFolder(target)) {
      throw new Error(tMsg('errors.systemFolderDelete'));
    }
    const deleteContents = options?.deleteContents !== false;
    const ids = new Set(collectDescendantFolderIds(snap.folders, id));
    const folders = snap.folders.filter((f) => !ids.has(f.id));
    const unfiledId =
      snap.folders.find((f) => isUnfiledGameFolder(f))?.id ?? UNFILED_GAME_FOLDER_ID;
    const removed = deleteContents
      ? snap.games.filter((g) => g.folderId && ids.has(g.folderId))
      : [];
    const games = deleteContents
      ? snap.games.filter((g) => !g.folderId || !ids.has(g.folderId))
      : snap.games.map((g) =>
          g.folderId && ids.has(g.folderId) ? { ...g, folderId: unfiledId } : g,
        );
    const tombstones = [
      ...new Set([...(snap.syncDeletedIds ?? []), ...[...ids], ...removed.map((game) => game.id)]),
    ];
    const persisted = await this.persist({
      version: 2,
      folders,
      games,
      syncDeletedIds: tombstones,
    });
    for (const game of removed) {
      await prunePgnCommentFile('gameLibrary', game.id);
    }
    return persisted;
  }

  async moveGame(gameId: string, folderId: string | null): Promise<ImportedChessGame | null> {
    if (this.published || this.rehearsal) {
      await this.editPublished({ kind: 'move', id: gameId, folderId });
      return this.published!.game(gameId);
    }
    const snap = await this.getSnapshot();
    const unfiledId =
      snap.folders.find((f) => isUnfiledGameFolder(f))?.id ?? UNFILED_GAME_FOLDER_ID;
    const targetId = folderId ?? unfiledId;
    if (!snap.folders.some((f) => f.id === targetId)) {
      throw new Error(tMsg('errors.folderNotFound'));
    }
    const index = snap.games.findIndex((g) => g.id === gameId);
    if (index < 0) return null;
    const updated = { ...snap.games[index]!, folderId: targetId, updatedAt: Date.now() };
    const games = [...snap.games];
    games[index] = updated;
    await this.persist({ ...snap, games });
    return updated;
  }

  async renameGame(
    gameId: string,
    displayName: string,
  ): Promise<ImportedChessGame | null> {
    this.refuseResumeConsumer();
    if (this.published) return this.published.rename(gameId, displayName);
    const snap = await this.getSnapshot();
    const index = snap.games.findIndex((g) => g.id === gameId);
    if (index < 0) return null;
    const name = displayName.trim();
    const updated: ImportedChessGame = {
      ...snap.games[index]!,
      displayName: name.length > 0 ? name : undefined,
      updatedAt: Date.now(),
    };
    const games = [...snap.games];
    games[index] = updated;
    await this.persist({ ...snap, games });
    return updated;
  }

  /**
   * Parse PGN and persist. On a published SQLite library with a workspace port
   * (Rehearsal / future product activation), routes through journaled `addGames`.
   * Published without a mutation port still refuses (`consumer_suspended`).
   * Preview/Dev KV path is unchanged.
   */
  async importPgnText(
    pgnText: string,
    fileName?: string,
    options?: {
      displayNames?: Record<number, string>;
      folderId?: string | null;
      /** When true (default), stem of fileName becomes displayName if unset. */
      useFileNameAsDisplayName?: boolean;
      /**
       * When set, only these game indices (from light index) are parsed/imported.
       * Omit to import every game in the text (legacy / small files).
       */
      gameIndices?: number[];
      /** Precomputed light index entries (optional; rebuilt when omitted). */
      indexEntries?: PgnGameIndexEntry[];
    },
  ): Promise<ImportPgnResult & { snapshot: GameLibrarySnapshot; parsedCount?: number }> {
    if (this.published && !this.rehearsal) throw Error('consumer_suspended');

    const context = await this.resolveImportContext();
    const existing = context.fingerprints;

    let result: ImportPgnResult & { parsedCount?: number };
    if (options?.gameIndices && options.gameIndices.length > 0) {
      const entries =
        options.indexEntries ?? indexPgnGamesLight(pgnText).entries;
      result = importSelectedPgnGames(pgnText, entries, options.gameIndices, {
        fileName,
        existingFingerprints: existing,
        importedAt: Date.now(),
        displayNamesByIndex: options.displayNames,
      });
    } else {
      result = importPgnGames(pgnText, {
        fileName,
        existingFingerprints: existing,
        importedAt: Date.now(),
      });
    }

    if (result.imported.length === 0) {
      return { ...result, snapshot: context.snapshot };
    }
    const names = options?.displayNames;
    const folderId = options?.folderId ?? context.unfiledId;
    const useFile =
      options?.useFileNameAsDisplayName !== false
        ? displayNameFromFilename(fileName)
        : '';
    result.imported = result.imported.map((game, index) => {
      const name =
        names?.[index]?.trim() ||
        game.displayName?.trim() ||
        useFile ||
        undefined;
      return {
        ...game,
        displayName: name || undefined,
        folderId,
      };
    });

    if (this.isPublishedSqlite) {
      // Lot 03: product PGN / Lichess / Chess.com persist via journaled addGames.
      const snapshot = await this.addGames(result.imported);
      for (const game of result.imported) {
        const pgn = game.source.rawPgn;
        if (pgn) void scheduleImportedPgnComments(pgn, 'gameLibrary', game.id);
      }
      return { ...result, snapshot };
    }

    const next: GameLibrarySnapshot = {
      version: 2,
      folders: context.snapshot.folders,
      games: [...result.imported, ...context.snapshot.games],
      syncDeletedIds: context.snapshot.syncDeletedIds,
    };
    await this.persist(next);
    for (const game of result.imported) {
      const pgn = game.source.rawPgn;
      if (pgn) void scheduleImportedPgnComments(pgn, 'gameLibrary', game.id);
    }
    return { ...result, snapshot: next };
  }

  /** Fingerprints + unfiled folder for import dedupe without assuming KV. */
  private async resolveImportContext(): Promise<{
    fingerprints: Set<string>;
    unfiledId: string;
    snapshot: GameLibrarySnapshot;
  }> {
    if (this.isPublishedSqlite) {
      // Lab / migrated fixtures may lack À classer — create it before import.
      const unfiledId = await this.getUnfiledFolderId();
      try {
        const snap = await this.getSnapshot();
        return {
          fingerprints: new Set(snap.games.map((g) => g.fingerprint).filter(Boolean)),
          unfiledId:
            snap.folders.find((f) => isUnfiledGameFolder(f))?.id ?? unfiledId,
          snapshot: snap,
        };
      } catch {
        // Large published libraries may refuse a full snapshot (library_page_required).
        const folders = await this.listFolders(null);
        return {
          fingerprints: new Set(),
          unfiledId:
            folders.find((f) => isUnfiledGameFolder(f))?.id ?? unfiledId,
          snapshot: {
            version: 2,
            folders,
            games: [],
            syncDeletedIds: [],
          },
        };
      }
    }
    const snap = await this.getSnapshot();
    return {
      fingerprints: new Set(snap.games.map((g) => g.fingerprint).filter(Boolean)),
      unfiledId:
        snap.folders.find((f) => isUnfiledGameFolder(f))?.id ?? UNFILED_GAME_FOLDER_ID,
      snapshot: snap,
    };
  }

  /** Persist already-built imported games (after naming prompts). */
  async addGames(games: ImportedChessGame[]): Promise<GameLibrarySnapshot> {
    if (this.published || this.resumeOnly || this.rehearsal) {
      await this.editPublished({ kind: 'add', games });
      try {
        return await this.getSnapshot();
      } catch {
        return { version: 2, folders: [], games, syncDeletedIds: [] };
      }
    }
    if (games.length === 0) {
      return this.getSnapshot();
    }
    const snap = await this.getSnapshot();
    const existing = new Set(snap.games.map((g) => g.fingerprint));
    const fresh = games
      .filter((g) => !existing.has(g.fingerprint))
      .map((g) => ({
        ...g,
        folderId:
          g.folderId ??
          snap.folders.find((f) => isUnfiledGameFolder(f))?.id ??
          UNFILED_GAME_FOLDER_ID,
        displayName:
          g.displayName?.trim() || displayNameFromFilename(g.source.fileName) || undefined,
      }));
    const next: GameLibrarySnapshot = {
      version: 2,
      folders: snap.folders,
      games: [...fresh, ...snap.games],
      syncDeletedIds: snap.syncDeletedIds,
    };
    const persisted = await this.persist(next);
    for (const game of fresh) {
      const pgn = game.source.rawPgn;
      if (pgn) void scheduleImportedPgnComments(pgn, 'gameLibrary', game.id);
    }
    return persisted;
  }

  async deleteGame(id: string): Promise<GameLibrarySnapshot> {
    if (this.published || this.rehearsal) {
      await this.editPublished({ kind: 'delete', id });
      try {
        return await this.getSnapshot();
      } catch {
        return { version: 2, folders: [], games: [], syncDeletedIds: [id] };
      }
    }
    const snap = await this.getSnapshot();
    const next: GameLibrarySnapshot = {
      version: 2,
      folders: snap.folders,
      games: snap.games.filter((g) => g.id !== id),
      syncDeletedIds: [...new Set([...(snap.syncDeletedIds ?? []), id])],
    };
    const persisted = await this.persist(next);
    await prunePgnCommentFile('gameLibrary', id);
    return persisted;
  }

  /**
   * @deprecated Analysis completeness is session-memory only.
   * Clears any stale durable badge instead of writing one.
   */
  async markAnalyzed(
    id: string,
    _meta: { profileId: string; analyzedAt?: number },
  ): Promise<ImportedChessGame | null> {
    if (this.published) throw Error('consumer_suspended');
    const snap = await this.getSnapshot();
    const index = snap.games.findIndex((g) => g.id === id);
    if (index < 0) return null;
    const game = snap.games[index]!;
    if (!game.analysis) return game;
    const updated: ImportedChessGame = { ...game };
    delete updated.analysis;
    const games = [...snap.games];
    games[index] = updated;
    await this.persist({
      version: 2,
      folders: snap.folders,
      games,
      syncDeletedIds: snap.syncDeletedIds,
    });
    return updated;
  }
}

const historicalGameLibraryStore = new GameLibraryStore();
export const gameLibraryStore: GameLibraryStore = privateStoreFacade(
  historicalGameLibraryStore,
  'gameLibrary',
);
