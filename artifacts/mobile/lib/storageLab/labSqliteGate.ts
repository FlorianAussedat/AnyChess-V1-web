/**
 * Serial gate + connection registry for Storage Lab SQLite.
 *
 * Expo rejects deleteDatabaseAsync while any connection to that file is open.
 * All lab opens/closes/resets for a given dbName must go through this module.
 */
export type LabConnectionRecord = {
  id: string;
  dbName: string;
  openedAt: string;
  closedAt: string | null;
  purpose: string;
  close: () => Promise<void>;
  usable: () => boolean;
};

type GateState = {
  chain: Promise<unknown>;
  connections: Map<string, LabConnectionRecord>;
  log: LabSqliteLogEntry[];
};

export type LabSqliteLogEntry = {
  at: string;
  dbName: string;
  event:
    | 'open'
    | 'close'
    | 'close_failed'
    | 'close_synced_external'
    | 'reset_begin'
    | 'reset_deleted'
    | 'reset_done'
    | 'gate';
  connectionId?: string;
  detail?: string;
  activeCount?: number;
};

function isAlreadyClosedError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return /sqlite_handle_expired|already closed|already been closed|is closed|closed database|database is not open/i.test(
    msg,
  );
}

const gates = new Map<string, GateState>();
const MAX_LOG = 80;
let seq = 0;

function stateFor(dbName: string): GateState {
  let s = gates.get(dbName);
  if (!s) {
    s = { chain: Promise.resolve(), connections: new Map(), log: [] };
    gates.set(dbName, s);
  }
  return s;
}

function pushLog(dbName: string, entry: Omit<LabSqliteLogEntry, 'at' | 'dbName'>) {
  const s = stateFor(dbName);
  s.log.push({ at: new Date().toISOString(), dbName, ...entry });
  if (s.log.length > MAX_LOG) s.log.splice(0, s.log.length - MAX_LOG);
}

export function nextLabConnectionId(purpose: string): string {
  seq += 1;
  return `lab-${purpose}-${seq}-${Date.now().toString(36)}`;
}

export function activeLabConnectionCount(dbName: string): number {
  const s = stateFor(dbName);
  let n = 0;
  for (const c of s.connections.values()) {
    if (c.closedAt == null && c.usable()) n += 1;
  }
  return n;
}

export function readLabSqliteLog(dbName?: string): LabSqliteLogEntry[] {
  if (dbName) return [...stateFor(dbName).log];
  const all: LabSqliteLogEntry[] = [];
  for (const s of gates.values()) all.push(...s.log);
  return all.sort((a, b) => a.at.localeCompare(b.at));
}

/** Run exclusive work for one lab database file. */
export async function withLabSqliteGate<T>(
  dbName: string,
  label: string,
  fn: () => Promise<T>,
): Promise<T> {
  const s = stateFor(dbName);
  pushLog(dbName, {
    event: 'gate',
    detail: `acquire:${label}`,
    activeCount: activeLabConnectionCount(dbName),
  });
  let release!: () => void;
  const wait = new Promise<void>((r) => {
    release = r;
  });
  const prev = s.chain;
  s.chain = prev.then(() => wait);
  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    pushLog(dbName, {
      event: 'gate',
      detail: `release:${label}`,
      activeCount: activeLabConnectionCount(dbName),
    });
    release();
  }
}

export function registerLabConnection(rec: LabConnectionRecord): void {
  const s = stateFor(rec.dbName);
  s.connections.set(rec.id, rec);
  pushLog(rec.dbName, {
    event: 'open',
    connectionId: rec.id,
    detail: rec.purpose,
    activeCount: activeLabConnectionCount(rec.dbName),
  });
}

export async function closeLabConnectionStrict(
  dbName: string,
  connectionId: string,
): Promise<void> {
  await syncOrCloseLabConnection(dbName, connectionId);
}

/**
 * Single native close path for a registered handle.
 * - If already marked closed in the registry → no-op.
 * - If the engine was closed outside the gate (coordinator `db.close()`) → sync
 *   registry without treating a successful prior close as a failure.
 * - If still usable → perform the real close.
 * - True native close failures (validity unknown) propagate — never swallowed.
 */
export async function syncOrCloseLabConnection(
  dbName: string,
  connectionId: string,
): Promise<'closed' | 'already_closed' | 'synced_external'> {
  const s = stateFor(dbName);
  const rec = s.connections.get(connectionId);
  if (!rec || rec.closedAt) return 'already_closed';

  const externallyClosed = !rec.usable();
  try {
    await rec.close();
    rec.closedAt = new Date().toISOString();
    if (externallyClosed) {
      pushLog(dbName, {
        event: 'close_synced_external',
        connectionId,
        detail: 'engine_already_unusable_synced',
        activeCount: activeLabConnectionCount(dbName),
      });
      return 'synced_external';
    }
    pushLog(dbName, {
      event: 'close',
      connectionId,
      detail: 'ok',
      activeCount: activeLabConnectionCount(dbName),
    });
    return 'closed';
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (isAlreadyClosedError(e) || externallyClosed) {
      // Native close already succeeded (or engine reports closed) — registry catch-up.
      rec.closedAt = new Date().toISOString();
      pushLog(dbName, {
        event: 'close_synced_external',
        connectionId,
        detail: `synced:${msg}`,
        activeCount: activeLabConnectionCount(dbName),
      });
      return 'synced_external';
    }
    pushLog(dbName, {
      event: 'close_failed',
      connectionId,
      detail: msg,
      activeCount: activeLabConnectionCount(dbName),
    });
    throw new Error(`storage_lab_close_failed:${connectionId}:${msg}`);
  }
}

/**
 * Close every registered live handle for dbName. Fails if any close fails —
 * never proceeds to delete while a connection may still be open.
 */
export async function closeAllLabConnectionsStrict(dbName: string): Promise<void> {
  const s = stateFor(dbName);
  const live = [...s.connections.values()].filter((c) => c.closedAt == null);
  const errors: string[] = [];
  for (const c of live) {
    try {
      await closeLabConnectionStrict(dbName, c.id);
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  // Drop closed entries
  for (const [id, c] of s.connections) {
    if (c.closedAt) s.connections.delete(id);
  }
  if (errors.length) {
    throw new Error(`storage_lab_close_all_failed:${errors.join(' | ')}`);
  }
  if (activeLabConnectionCount(dbName) > 0) {
    throw new Error(
      `storage_lab_handles_still_active:${activeLabConnectionCount(dbName)}`,
    );
  }
}

export function labSqliteLogReset(dbName: string, event: LabSqliteLogEntry['event'], detail?: string) {
  pushLog(dbName, { event, detail, activeCount: activeLabConnectionCount(dbName) });
}
