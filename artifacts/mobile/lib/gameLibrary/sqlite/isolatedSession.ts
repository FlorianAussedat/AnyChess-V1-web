import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { readControl } from '../../openingsSqlite/workspaceControl.ts';
import { CLOUD_SESSION_KEY } from '../../cloud/syncableKeys.ts';
import { GameLibraryStore } from '../GameLibraryStore.ts';
import { type FixtureSpace, switchPublishedFixture } from './publishedWorkspace.ts';
import { rehearsalKind } from './isolatedRuntime.ts';
import { requireProof as check } from './historicalLibrary.ts';
import { libraryRoute } from './migrationCoordinator.ts';
import type { CloudUser } from '../../cloud/types.ts';

// A caller supplies previously verified, distinct local namespaces. Authentication
// alone can never adopt a namespace or create an empty guest.
export class IsolatedSession {
  private readonly spaces = new Map<string, FixtureSpace>();
  private readonly db: () => Promise<Db>;
  private active?: { space: FixtureSpace; epoch: number; store: GameLibraryStore };
  constructor(db: () => Promise<Db>, spaces: FixtureSpace[]) {
    this.db = db;
    for (const space of spaces) {
      rehearsalKind(space.kv);
      check(
        !this.spaces.has(space.owner) && ![...this.spaces.values()].some((s) => s.kv === space.kv),
        'owner_changed',
      );
      this.spaces.set(space.owner, space);
    }
  }
  get store() {
    check(this.active, 'consumer_suspended');
    return this.active.store;
  }
  retire() {
    this.active?.store.discardCachedSnapshot();
    this.active = undefined;
  }
  async select(user?: CloudUser | null) {
    const db = await this.db();
    const prior = this.active;
    const next = await db.withTransaction(async (tx) => {
      const control = await readControl(tx);
      check(control && !control.pending, 'owner_changed');
      const owner = user === undefined ? control.owner : (user?.id ?? 'guest');
      const space = this.spaces.get(owner);
      check(space, 'owner_changed');
      if (prior)
        check(
          prior.epoch === (control.epoch ?? 0) && prior.space.owner === control.owner,
          'stale_library',
        );
      if (owner !== control.owner) {
        check(prior, 'owner_changed');
        await switchPublishedFixture(tx, prior.space, prior.epoch, space);
      }
      const store = await GameLibraryStore.forPublishedFixture(tx, owner, space.kv);
      store.discardCachedSnapshot();
      const raw = await space.kv.getItem(CLOUD_SESSION_KEY);
      const local = raw ? JSON.parse(raw).user : null;
      check(
        owner === 'guest'
          ? local === null
          : local?.id === owner && (!user || user.email === local.email),
        'owner_changed',
      );
      const route = await libraryRoute(tx, owner);
      return {
        space,
        epoch: route.epoch,
        user: local ? { id: owner, email: String(local.email) } : null,
      };
    });
    this.retire();
    const store = await GameLibraryStore.forPublishedFixture(db, next.space.owner, next.space.kv);
    const live = await db.withTransaction((tx) => libraryRoute(tx, next.space.owner));
    check(live.epoch === next.epoch, 'stale_library');
    this.active = { ...next, store };
    return next.user;
  }
}
