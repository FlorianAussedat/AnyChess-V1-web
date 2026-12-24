/**
 * SQLite product diagnostic for Preview and Dev.
 * Real measurements are separated from values that could not be read.
 * A missing measurement is never reported as zero.
 */
import type { GuestBackupInventory } from './guestSnapshotValidate.ts';
import type { Catalog } from './generationBackupProtocol.ts';
import {
  SQLITE_PREVIEW_DB_NAME,
  SQLITE_PREVIEW_SESSION_DB_NAME,
} from './constants.ts';
import type { SqlitePreviewFileStat } from './filesystem.ts';

export type DiagnosticMeasure<T> =
  | { status: 'measured'; value: T }
  | { status: 'unavailable'; reason: string };

export type SqliteFileFamily = {
  name: string;
  database: DiagnosticMeasure<number | null>;
  wal: DiagnosticMeasure<number | null>;
  shm: DiagnosticMeasure<number | null>;
};

export type SqliteProductDiagnostic = {
  engine: 'sqlite';
  measuredAt: string;
  durationMs: DiagnosticMeasure<number>;
  files: SqliteFileFamily[];
  freeDiskBytes: DiagnosticMeasure<number>;
  inventory: DiagnosticMeasure<GuestBackupInventory>;
  integrity: DiagnosticMeasure<string>;
  connection: DiagnosticMeasure<{
    owner: string | null;
    lifecycle: string | null;
    openCount: number;
  }>;
  backups: DiagnosticMeasure<{
    currentId: string | null;
    previousId: string | null;
  }>;
  timings: {
    filesMs: DiagnosticMeasure<number>;
    inventoryMs: DiagnosticMeasure<number>;
    integrityMs: DiagnosticMeasure<number>;
    backupsMs: DiagnosticMeasure<number>;
  };
};

export type SqliteProductDiagnosticPorts = {
  now?: () => number;
  statFile: (name: string) => Promise<SqlitePreviewFileStat>;
  freeDiskBytes?: () => Promise<number | null>;
  readInventory?: () => Promise<GuestBackupInventory>;
  readIntegrity?: () => Promise<string>;
  readConnection?: () => { owner: string | null; lifecycle: string | null; openCount: number };
  readBackups?: () => Promise<Catalog>;
  databaseNames?: string[];
};

function unavailable<T>(reason: string): DiagnosticMeasure<T> {
  return { status: 'unavailable', reason };
}

function measured<T>(value: T): DiagnosticMeasure<T> {
  return { status: 'measured', value };
}

function fileMeasure(stat: SqlitePreviewFileStat): DiagnosticMeasure<number | null> {
  if (stat.presence === 'unknown' || !stat.readable) {
    return unavailable('file_unreadable');
  }
  if (stat.presence === 'absent') return measured(null);
  if (typeof stat.bytes !== 'number') return unavailable('size_unreadable');
  return measured(stat.bytes);
}

async function timed<T>(
  now: () => number,
  work: () => Promise<T>,
): Promise<{ value: T; ms: number }> {
  const started = now();
  const value = await work();
  return { value, ms: Math.max(0, now() - started) };
}

async function readFamily(
  name: string,
  statFile: (file: string) => Promise<SqlitePreviewFileStat>,
): Promise<SqliteFileFamily> {
  const database = fileMeasure(await statFile(name));
  const wal = fileMeasure(await statFile(`${name}-wal`));
  const shm = fileMeasure(await statFile(`${name}-shm`));
  return { name, database, wal, shm };
}

export async function readSqliteProductDiagnostic(
  ports: SqliteProductDiagnosticPorts,
): Promise<SqliteProductDiagnostic> {
  const now = ports.now ?? (() => Date.now());
  const started = now();
  const names = ports.databaseNames ?? [SQLITE_PREVIEW_DB_NAME, SQLITE_PREVIEW_SESSION_DB_NAME];

  let files: SqliteFileFamily[] = [];
  let filesMs: DiagnosticMeasure<number> = unavailable('files_not_read');
  try {
    const timedFiles = await timed(now, async () => {
      const families: SqliteFileFamily[] = [];
      for (const name of names) families.push(await readFamily(name, ports.statFile));
      return families;
    });
    files = timedFiles.value;
    filesMs = measured(timedFiles.ms);
  } catch {
    files = names.map((name) => ({
      name,
      database: unavailable('file_unreadable'),
      wal: unavailable('file_unreadable'),
      shm: unavailable('file_unreadable'),
    }));
  }

  let freeDiskBytes: DiagnosticMeasure<number> = unavailable('free_disk_unavailable');
  if (ports.freeDiskBytes) {
    try {
      const free = await ports.freeDiskBytes();
      freeDiskBytes = typeof free === 'number' && Number.isFinite(free) ? measured(free) : unavailable('free_disk_unavailable');
    } catch {
      freeDiskBytes = unavailable('free_disk_unavailable');
    }
  }

  let inventory: DiagnosticMeasure<GuestBackupInventory> = unavailable('inventory_unavailable');
  let inventoryMs: DiagnosticMeasure<number> = unavailable('inventory_unavailable');
  if (ports.readInventory) {
    try {
      const timedInventory = await timed(now, ports.readInventory);
      inventory = measured(timedInventory.value);
      inventoryMs = measured(timedInventory.ms);
    } catch (error) {
      inventory = unavailable(error instanceof Error ? error.message : 'inventory_unavailable');
    }
  }

  let integrity: DiagnosticMeasure<string> = unavailable('integrity_unavailable');
  let integrityMs: DiagnosticMeasure<number> = unavailable('integrity_unavailable');
  if (ports.readIntegrity) {
    try {
      const timedIntegrity = await timed(now, ports.readIntegrity);
      integrity = measured(timedIntegrity.value);
      integrityMs = measured(timedIntegrity.ms);
    } catch (error) {
      integrity = unavailable(error instanceof Error ? error.message : 'integrity_unavailable');
    }
  }

  let connection: SqliteProductDiagnostic['connection'] = unavailable('connection_unavailable');
  if (ports.readConnection) {
    try {
      connection = measured(ports.readConnection());
    } catch (error) {
      connection = unavailable(error instanceof Error ? error.message : 'connection_unavailable');
    }
  }

  let backups: SqliteProductDiagnostic['backups'] = unavailable('backups_unavailable');
  let backupsMs: DiagnosticMeasure<number> = unavailable('backups_unavailable');
  if (ports.readBackups) {
    try {
      const timedBackups = await timed(now, ports.readBackups);
      backups = measured({
        currentId: timedBackups.value.currentId,
        previousId: timedBackups.value.previousId,
      });
      backupsMs = measured(timedBackups.ms);
    } catch (error) {
      backups = unavailable(error instanceof Error ? error.message : 'backups_unavailable');
    }
  }

  return {
    engine: 'sqlite',
    measuredAt: new Date(started).toISOString(),
    durationMs: measured(Math.max(0, now() - started)),
    files,
    freeDiskBytes,
    inventory,
    integrity,
    connection,
    backups,
    timings: { filesMs, inventoryMs, integrityMs, backupsMs },
  };
}

function formatMeasure(measure: DiagnosticMeasure<unknown>): string {
  if (measure.status === 'unavailable') return `unavailable:${measure.reason}`;
  if (measure.value == null) return 'absent';
  if (typeof measure.value === 'object') return JSON.stringify(measure.value);
  return String(measure.value);
}

export function formatSqliteProductDiagnostic(report: SqliteProductDiagnostic): string {
  const lines = [
    `engine=${report.engine}`,
    `measuredAt=${report.measuredAt}`,
    `durationMs=${formatMeasure(report.durationMs)}`,
    `freeDiskBytes=${formatMeasure(report.freeDiskBytes)}`,
  ];
  for (const file of report.files) {
    lines.push(
      `${file.name} db=${formatMeasure(file.database)} wal=${formatMeasure(file.wal)} shm=${formatMeasure(file.shm)}`,
    );
  }
  lines.push(`inventory=${formatMeasure(report.inventory)}`);
  lines.push(`integrity=${formatMeasure(report.integrity)}`);
  lines.push(`connection=${formatMeasure(report.connection)}`);
  lines.push(`backups=${formatMeasure(report.backups)}`);
  lines.push(`filesMs=${formatMeasure(report.timings.filesMs)}`);
  lines.push(`inventoryMs=${formatMeasure(report.timings.inventoryMs)}`);
  lines.push(`integrityMs=${formatMeasure(report.timings.integrityMs)}`);
  lines.push(`backupsMs=${formatMeasure(report.timings.backupsMs)}`);
  return lines.join('\n');
}

export async function readLiveSqliteProductDiagnostic(): Promise<SqliteProductDiagnostic> {
  const { statNativeSqlitePreviewFile } = await import('./nativeRuntime.ts');
  const { acquireGuestDatabase, admittedGuestSpace, guestDatabaseOpenCount } = await import('./guestAccess.ts');
  const { liveOwnerSession } = await import('./ownerSessionContext.ts');
  const { readGuestBackupCatalog, readLiveGuestBackupInventory } = await import('./guestBackupSession.ts');
  const { databaseNameForOwner } = await import('./ownerFiles.ts');

  const space = admittedGuestSpace();
  const owner = space && 'owner' in space ? space.owner : liveOwnerSession()?.owner ?? null;
  const names = [SQLITE_PREVIEW_DB_NAME, SQLITE_PREVIEW_SESSION_DB_NAME];
  if (owner && owner !== 'guest') {
    try {
      names.push(databaseNameForOwner(owner));
    } catch {
      // Owner id is not a local account file. Guest and session stay listed.
    }
  }

  return readSqliteProductDiagnostic({
    statFile: statNativeSqlitePreviewFile,
    databaseNames: names,
    freeDiskBytes: async () => {
      const FileSystem = await import('expo-file-system/legacy');
      if (typeof FileSystem.getFreeDiskStorageAsync !== 'function') return null;
      return FileSystem.getFreeDiskStorageAsync();
    },
    readInventory: space ? () => readLiveGuestBackupInventory() : undefined,
    readIntegrity: space
      ? async () => {
          const db = await acquireGuestDatabase();
          const row = await db.getFirst<{ integrity_check: string }>('PRAGMA integrity_check');
          return row?.integrity_check ?? 'missing';
        }
      : undefined,
    readConnection: () => {
      const live = liveOwnerSession();
      return {
        owner: live?.owner ?? owner,
        lifecycle: live?.lifecycle ?? (space ? 'admitted' : null),
        openCount: guestDatabaseOpenCount(),
      };
    },
    readBackups: space ? () => readGuestBackupCatalog() : undefined,
  });
}
