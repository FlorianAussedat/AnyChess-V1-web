/**
 * Local prototype client for library synchronisation.
 * Only tests construct it. Product sync stays disabled.
 */
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { ensureGuestLibrary } from '../../guestLibrary.ts';
import { assertOwnerSessionActive, type OwnerSessionContext } from '../../ownerSessionContext.ts';
import { SqlitePreviewError } from '../../errors.ts';
import { librarySpaceId } from '../libraryEntities.ts';
import { assertSyncScope } from '../outbox.ts';
import { SYNC_RPC, type SyncTransport } from './contract.ts';
import { listDependencies, markDependencyAbandoned } from './dependencies.ts';
import { confirmPendingResolutions, inspectConflict, resolveConflict, type ResolveConflictInput } from '../conflictResolution.ts';
import { listConflictRecords } from './conflicts.ts';
import { readSyncStatus, type SyncStatus } from './status.ts';
import { LibrarySyncAdapter } from './libraryAdapter.ts';
import { isSyncRunning, runSyncCycle, type SyncCycleReport, type SyncSessionOptions } from './session.ts';

export type LibrarySyncClientOptions = {
  db: OpeningsSqlDatabase;
  ownerId: string;
  transport: SyncTransport;
  /** When given, a closed or replaced owner session discards every response. */
  session?: OwnerSessionContext;
};

export class LibrarySyncClient {
  readonly adapter: LibrarySyncAdapter;
  private readonly options: LibrarySyncClientOptions;
  private readonly transport: SyncTransport;

  constructor(options: LibrarySyncClientOptions) {
    if (options.session && options.session.owner !== options.ownerId) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
    this.options = options;
    this.adapter = new LibrarySyncAdapter(options.ownerId);
    const guard = () => {
      if (options.session) assertOwnerSessionActive(options.session);
    };
    const wrap = <K extends keyof SyncTransport>(method: K): SyncTransport[K] =>
      (async (request: Parameters<SyncTransport[K]>[0]) => {
        guard();
        const response = await (options.transport[method] as (r: typeof request) => Promise<unknown>)(request);
        guard();
        return response;
      }) as SyncTransport[K];
    this.transport = Object.fromEntries((Object.keys(SYNC_RPC) as Array<keyof SyncTransport>).map((m) => [m, wrap(m)])) as unknown as SyncTransport;
  }

  status(): Promise<SyncStatus> {
    const { db, ownerId, session } = this.options;
    if (session) assertOwnerSessionActive(session);
    return readSyncStatus(db, ownerId, isSyncRunning(db));
  }

  private active() {
    const { db, ownerId, session } = this.options;
    if (session) assertOwnerSessionActive(session);
    return { db, ownerId };
  }

  conflicts(after?: string, limit?: number) {
    const { db, ownerId } = this.active();
    return listConflictRecords(db, ownerId, after, limit);
  }

  inspect(kind: ResolveConflictInput['entityKind'], id: string) {
    const { db, ownerId } = this.active();
    return inspectConflict(db, ownerId, kind, id);
  }

  resolve(input: Omit<ResolveConflictInput, 'ownerId' | 'session'> & { reviewToken: string }) {
    const { db, ownerId, session } = this.options;
    if (session) assertOwnerSessionActive(session);
    if (typeof input.reviewToken!=='string') throw new Error('sqlitepreview_conflict_resolution_stale');
    return resolveConflict(db, { ...input, ownerId, session });
  }

  dependencies(after?: string, limit?: number) {
    const { db, ownerId } = this.active();
    return listDependencies(db, ownerId, after, limit);
  }

  abandonDependency(kind: string, id: string, revision: number) {
    const { db, ownerId } = this.active();
    return markDependencyAbandoned(db, ownerId, kind, id, revision);
  }

  async sync(extra: Omit<SyncSessionOptions, 'db' | 'ownerId' | 'transport' | 'adapter' | 'harness'> = {}): Promise<SyncCycleReport> {
    const { db, ownerId, session } = this.options;
    if (session) assertOwnerSessionActive(session);
    await assertSyncScope(db, ownerId);
    await ensureGuestLibrary(db, await librarySpaceId(db));
    const report = await runSyncCycle({ ...extra, db, ownerId, transport: this.transport, adapter: this.adapter, harness: true });
    await confirmPendingResolutions(db, ownerId);
    return report;
  }
}
