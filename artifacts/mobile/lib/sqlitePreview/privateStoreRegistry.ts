/**
 * Stable facades for historical private-store imports.
 * On SQLite Essai, each facade resolves the instance created for the live owner session.
 * After that session closes, the facade refuses instead of falling back to a shared store.
 */
import { SqlitePreviewError } from './errors.ts';
import { liveOwnerSession, type OwnerSessionContext } from './ownerSessionContext.ts';
import { isSqlitePreviewRuntime } from './runtime.ts';

type SessionStoreResolver = (session: OwnerSessionContext) => Record<string, object>;

let resolveSessionStores: SessionStoreResolver | null = null;
let sessionStoresRequired = false;

function stale(): never {
  throw new SqlitePreviewError('sqlitepreview_stale_session');
}

export function registerPrivateStoreResolver(resolver: SessionStoreResolver | null): void {
  resolveSessionStores = resolver;
}

export function requirePrivateSessionStores(): void {
  sessionStoresRequired = true;
}

export function privateSessionStoresRequired(): boolean {
  return sessionStoresRequired;
}

export function resolvePrivateStore<T extends object>(historical: T, name: string): T {
  const live = liveOwnerSession();
  if (live && live.lifecycle === 'active' && resolveSessionStores) {
    const store = resolveSessionStores(live)[name];
    if (!store) stale();
    return store as T;
  }
  if (sessionStoresRequired || isSqlitePreviewRuntime()) stale();
  return historical;
}

/** The exported object stays the same. Each call runs on the store of the session live at entry. */
export function privateStoreFacade<T extends object>(historical: T, name: string): T {
  return new Proxy(historical, {
    get(_target, prop) {
      const current = resolvePrivateStore(historical, name);
      const value = Reflect.get(current, prop, current);
      return typeof value === 'function' ? value.bind(current) : value;
    },
    set(_target, prop, value) {
      const current = resolvePrivateStore(historical, name);
      return Reflect.set(current, prop, value, current);
    },
    has(_target, prop) {
      return Reflect.has(resolvePrivateStore(historical, name), prop);
    },
  });
}
