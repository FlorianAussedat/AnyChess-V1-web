/**
 * Explicit owner session for SQLite Essai.
 * A business operation receives the immutable session captured at its entry.
 * Closing that session permanently refuses later use, including through an old reference.
 * Context is passed explicitly. No asynchronous global store selects the owner.
 */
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

let nextId = 1;
let live: OwnerSessionContext | null = null;
let retiredCount = 0;
let sessionClosedListener: (() => void) | null = null;

export function setOwnerSessionClosedListener(listener: (() => void) | null): void {
  sessionClosedListener = listener;
}

function stale(): never {
  throw new SqlitePreviewError('sqlitepreview_stale_session');
}

export function liveOwnerSession(): OwnerSessionContext | null {
  return live;
}

export function assertOwnerSessionActive(context: OwnerSessionContext): void {
  if (context.lifecycle !== 'active') stale();
  if (!live || live.id !== context.id || live.lifecycle !== 'active') stale();
}

export function requireActiveOwnerSession(): OwnerSessionContext {
  const context = live;
  if (!context) stale();
  assertOwnerSessionActive(context);
  return context;
}

/** Capture the live session and keep that same context until the operation finishes. */
export async function runInOwnerSession<T>(
  work: (context: OwnerSessionContext) => Promise<T>,
  context: OwnerSessionContext = requireActiveOwnerSession(),
): Promise<T> {
  assertOwnerSessionActive(context);
  const result = await work(context);
  assertOwnerSessionActive(context);
  return result;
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
    sessionClosedListener?.();
    return;
  }
  if (live.lifecycle === 'closed' || live.lifecycle === 'protected') {
    sealPrivateDataScope();
    sessionClosedListener?.();
    return;
  }
  live.lifecycle = lifecycle === 'protected' ? 'protected' : 'closing';
  sealPrivateDataScope();
  sessionClosedListener?.();
}

export function closeOwnerSession(lifecycle: 'closed' | 'protected' = 'closed'): void {
  const context = live;
  live = null;
  if (!context) {
    sealPrivateDataScope();
    sessionClosedListener?.();
    return;
  }
  context.lifecycle = lifecycle;
  context.connection = null;
  retiredCount += 1;
  sealPrivateDataScope();
  sessionClosedListener?.();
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
      guard();
    },
    async run(sql: string, params?: readonly SqlValue[]) {
      guard();
      await db.run(sql, params);
      guard();
    },
    async getFirst<T extends Record<string, SqlValue>>(sql: string, params?: readonly SqlValue[]) {
      guard();
      const row = await db.getFirst<T>(sql, params);
      guard();
      return row;
    },
    async getAll<T extends Record<string, SqlValue>>(sql: string, params?: readonly SqlValue[]) {
      guard();
      const rows = await db.getAll<T>(sql, params);
      guard();
      return rows;
    },
    async withTransaction<T>(fn: (tx: OpeningsSqlDatabase) => Promise<T>) {
      guard();
      const result = await db.withTransaction(async (tx) => {
        guard();
        return fn(bindOwnerSessionHandle(context, tx));
      });
      guard();
      return result;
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
    retiredCount += 1;
  }
  live = null;
  retiredCount = 0;
  sessionClosedListener?.();
}

export function retiredOwnerSessionCountForTests(): number {
  return retiredCount;
}
