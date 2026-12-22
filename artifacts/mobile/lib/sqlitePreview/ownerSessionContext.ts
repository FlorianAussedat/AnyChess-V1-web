/**
 * Explicit owner session for SQLite Essai.
 * A business operation stays on the context captured when it starts.
 * Closing that context permanently refuses later use, including through an old reference.
 */
import { AsyncLocalStorage as NodeAsyncLocalStorage } from 'node:async_hooks';
import type { OpeningsSqlDatabase, SqlValue } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { SqlitePreviewError } from './errors.ts';
import { bumpPrivateDataScope, sealPrivateDataScope } from '../privateDataScope.ts';

export type OwnerSessionLifecycle = 'opening' | 'active' | 'closing' | 'closed' | 'protected';

export type OwnerSessionContext = {
  readonly id: number;
  readonly owner: string;
  readonly spaceId: string | null;
  readonly generation: string | null;
  readonly epoch: number;
  lifecycle: OwnerSessionLifecycle;
  connection: OpeningsSqlDatabase | null;
};

const als = new NodeAsyncLocalStorage<OwnerSessionContext>();

let nextId = 1;
let live: OwnerSessionContext | null = null;
const retired: OwnerSessionContext[] = [];

function stale(): never {
  throw new SqlitePreviewError('sqlitepreview_stale_session');
}

export function currentOwnerSession(): OwnerSessionContext | null {
  return als.getStore() ?? live;
}

export function liveOwnerSession(): OwnerSessionContext | null {
  return live;
}

export function assertOwnerSessionActive(context: OwnerSessionContext): void {
  if (context.lifecycle !== 'active') stale();
  if (!live || live.id !== context.id || live.lifecycle !== 'active') stale();
}

export function requireActiveOwnerSession(): OwnerSessionContext {
  const context = als.getStore() ?? live;
  if (!context) stale();
  assertOwnerSessionActive(context);
  return context;
}

/** Run a multi-step business operation on the session that is live at entry. */
export async function runInOwnerSession<T>(work: (context: OwnerSessionContext) => Promise<T>): Promise<T> {
  const existing = als.getStore();
  if (existing) {
    assertOwnerSessionActive(existing);
    const result = await work(existing);
    assertOwnerSessionActive(existing);
    return result;
  }
  const context = requireActiveOwnerSession();
  return als.run(context, async () => {
    assertOwnerSessionActive(context);
    const result = await work(context);
    assertOwnerSessionActive(context);
    return result;
  });
}

export function publishOwnerSession(input: {
  owner: string;
  spaceId: string | null;
  generation: string | null;
  epoch: number;
}): OwnerSessionContext {
  if (live && live.lifecycle === 'active') {
    closeOwnerSession('closed');
  }
  const context: OwnerSessionContext = {
    id: nextId++,
    owner: input.owner,
    spaceId: input.spaceId,
    generation: input.generation,
    epoch: input.epoch,
    lifecycle: 'active',
    connection: null,
  };
  live = context;
  bumpPrivateDataScope();
  return context;
}

export function sealOwnerSession(lifecycle: 'closing' | 'protected' = 'closing'): void {
  if (!live) {
    sealPrivateDataScope();
    return;
  }
  if (live.lifecycle === 'closed' || live.lifecycle === 'protected') {
    sealPrivateDataScope();
    return;
  }
  live.lifecycle = lifecycle === 'protected' ? 'protected' : 'closing';
  sealPrivateDataScope();
}

export function closeOwnerSession(lifecycle: 'closed' | 'protected' = 'closed'): void {
  const context = live;
  live = null;
  if (!context) {
    sealPrivateDataScope();
    return;
  }
  context.lifecycle = lifecycle;
  context.connection = null;
  retired.push(context);
  sealPrivateDataScope();
}

export function attachOwnerSessionConnection(context: OwnerSessionContext, connection: OpeningsSqlDatabase): void {
  assertOwnerSessionActive(context);
  context.connection = connection;
}

export function bindOwnerSessionHandle(
  context: OwnerSessionContext,
  db: OpeningsSqlDatabase,
): OpeningsSqlDatabase {
  const guard = () => {
    assertOwnerSessionActive(context);
    if (context.connection == null) stale();
    if (db.usable === false) stale();
  };
  const wrapped: OpeningsSqlDatabase = {
    get usable() {
      return context.lifecycle === 'active' && live?.id === context.id && db.usable !== false;
    },
    get nativeCloseState() {
      return db.nativeCloseState;
    },
    async exec(sql: string) {
      guard();
      await db.exec(sql);
    },
    async run(sql: string, params?: readonly SqlValue[]) {
      guard();
      await db.run(sql, params);
    },
    async getFirst<T extends Record<string, SqlValue>>(sql: string, params?: readonly SqlValue[]) {
      guard();
      return db.getFirst<T>(sql, params);
    },
    async getAll<T extends Record<string, SqlValue>>(sql: string, params?: readonly SqlValue[]) {
      guard();
      return db.getAll<T>(sql, params);
    },
    async withTransaction<T>(fn: (tx: OpeningsSqlDatabase) => Promise<T>) {
      guard();
      return db.withTransaction(async (tx) => {
        guard();
        return fn(bindOwnerSessionHandle(context, tx));
      });
    },
    async close() {
      stale();
    },
  };
  return wrapped;
}

export function resetOwnerSessionForTests(): void {
  if (live) {
    live.lifecycle = 'closed';
    live.connection = null;
    retired.push(live);
  }
  live = null;
}

export function retiredOwnerSessionCountForTests(): number {
  return retired.length;
}
