/**
 * Presents the local Supabase stack through the inspection surface that the
 * 05D.1 scenarios use. Every protocol call goes to the real stack.
 */
import { SYNC_LIMITS, type RemoteAppId, type SyncTransport } from '../../sync/remote/contract.ts';
import { USER_A, USER_B } from '../lot05d1Fixture.ts';
import type { Fault, MemorySyncServer } from '../memorySyncServer.ts';
import { createAccount, entities, entity, FaultProxy, resetSpaces, setQuota, signIn, space, sql, type Account, type Session } from './stack.ts';

export type ReplaySnapshot = Map<string, { head: number; localSupabase: Account }>;

export class ReplayBackend {
  readonly calls: Array<keyof SyncTransport> = [];
  private readonly sessions = new Map<string, Session>();
  private readonly proxy: FaultProxy;

  private constructor(proxy: FaultProxy) {
    this.proxy = proxy;
  }

  static async create() {
    resetSpaces();
    const backend = new ReplayBackend(await FaultProxy.start());
    for (const id of [USER_A, USER_B]) backend.sessions.set(id, await signIn(await createAccount(id)));
    return backend;
  }

  async close() {
    await this.proxy.close();
  }

  set quotaBytes(bytes: number) {
    setQuota(USER_A, bytes === 0 ? 1 : Math.min(bytes, SYNC_LIMITS.spaceBytes));
  }

  fault(f: Fault) {
    if (f.error) throw new Error('custom faults are not replayed');
    this.proxy.fault(f.method, { kind: f.when === 'before' ? 'drop-before' : 'drop-after' });
  }

  set disabled(on: boolean) {
    sql(`update anychess_sync.service set suspended = ${on ? 'true' : 'false'};`);
  }

  /** Ages every stored timestamp, as if `days` had passed. */
  advanceDays(days: number) {
    const d = `interval '${Math.floor(days)} days'`;
    sql(`update anychess_sync.installations set last_seen_at = last_seen_at - ${d}, delete_window_at = delete_window_at - ${d};
         update anychess_sync.entities set updated_at = updated_at - ${d};
         update anychess_sync.receipts set created_at = created_at - ${d};
         update anychess_sync.anchors set issued_at = issued_at - ${d};`);
  }

  compact() {
    sql('select anychess_sync.compact();');
  }

  space(user: string, app: RemoteAppId) {
    return space(user, app);
  }

  entities(user: string, app: RemoteAppId) {
    return entities(user, app);
  }

  entity(user: string, app: RemoteAppId, kind: string, id: string) {
    return entity(user, kind, id, app);
  }

  transport(user: string): SyncTransport {
    const real = this.sessions.get(user)!.transport({ url: this.proxy.url });
    const dev = this.sessions.get(user)!.transport({ url: this.proxy.url, appId: 'dev' });
    const wrap = <K extends keyof SyncTransport>(m: K) =>
      ((r: Parameters<SyncTransport[K]>[0]) => {
        this.calls.push(m);
        return ((r.appId === 'dev' ? dev : real)[m] as (q: typeof r) => Promise<unknown>)(r);
      }) as SyncTransport[K];
    return { open: wrap('open'), push: wrap('push'), lookup: wrap('lookup'), pull: wrap('pull'), snapshot: wrap('snapshot'), completeReconcile: wrap('completeReconcile'), content: wrap('content') };
  }

  backup(): ReplaySnapshot {
    return new Map([[USER_A, { head: space(USER_A)!.head, localSupabase: this.sessions.get(USER_A)!.account }]]);
  }

  /** The child process wrote to the same real stack. */
  restore(copy: ReplaySnapshot) {
    if (copy.get(USER_A)?.localSupabase.id !== USER_A) throw new Error('unexpected snapshot');
  }

  asServer() {
    return this as unknown as MemorySyncServer;
  }
}
