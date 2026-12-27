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
import type { SyncTransport } from './contract.ts';
import { LibrarySyncAdapter } from './libraryAdapter.ts';
import { runSyncCycle, type SyncCycleReport, type SyncSessionOptions } from './session.ts';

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
    this.transport = {
      open: wrap('open'), push: wrap('push'), lookup: wrap('lookup'), pull: wrap('pull'),
      snapshot: wrap('snapshot'), completeReconcile: wrap('completeReconcile'),
    };
  }

  async sync(extra: Pick<SyncSessionOptions, 'pageSize' | 'confirmMassDelete' | 'initialPublication'> = {}): Promise<SyncCycleReport> {
    const { db, ownerId, session } = this.options;
    if (session) assertOwnerSessionActive(session);
    await assertSyncScope(db, ownerId);
    await ensureGuestLibrary(db, await librarySpaceId(db));
    return runSyncCycle({ ...extra, db, ownerId, transport: this.transport, adapter: this.adapter, harness: true });
  }
}
