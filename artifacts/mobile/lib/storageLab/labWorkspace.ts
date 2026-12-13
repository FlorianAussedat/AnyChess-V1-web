/**
 * Storage Lab workspace lifecycle — create vs reopen without weakening
 * product `recordWorkspace` / A→B→A protections.
 */
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { readControl, recordWorkspace } from '../openingsSqlite/workspaceControl.ts';
import {
  STORAGE_LAB_FIXTURE_KEY,
  STORAGE_LAB_FIXTURE_VALUE,
} from './constants.ts';

export type LabWorkspaceState = {
  owner: string;
  epoch: number;
  pending: string | null;
  created: boolean;
};

async function readSeal(db: OpeningsSqlDatabase): Promise<string | null> {
  return (
    (
      await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key=?', [
        STORAGE_LAB_FIXTURE_KEY,
      ])
    )?.value ?? null
  );
}

async function ensureSeal(db: OpeningsSqlDatabase): Promise<void> {
  const seal = await readSeal(db);
  if (!seal) {
    await db.run('INSERT INTO meta VALUES(?,?)', [
      STORAGE_LAB_FIXTURE_KEY,
      STORAGE_LAB_FIXTURE_VALUE,
    ]);
    return;
  }
  if (seal !== STORAGE_LAB_FIXTURE_VALUE) {
    throw new Error('storage_lab_fixture_invalid');
  }
}

async function assertSeal(db: OpeningsSqlDatabase): Promise<void> {
  const seal = await readSeal(db);
  if (seal !== STORAGE_LAB_FIXTURE_VALUE) {
    throw new Error('storage_lab_fixture_invalid');
  }
}

/**
 * Create a brand-new lab workspace. Caller must guarantee the control plane is
 * empty (fresh DB or successful reset). Always goes through `recordWorkspace`.
 */
export async function createLabWorkspace(
  db: OpeningsSqlDatabase,
  owner: string,
): Promise<LabWorkspaceState> {
  const current = await readControl(db);
  if (current !== null) {
    // Leftover control after a supposed wipe — do not mask.
    throw new Error('workspace_changed');
  }
  await recordWorkspace(db, null, owner, null);
  await ensureSeal(db);
  const live = await readControl(db);
  if (!live || live.owner !== owner || live.pending !== null) {
    throw new Error('workspace_invalid');
  }
  return {
    owner: live.owner,
    epoch: live.epoch ?? 0,
    pending: live.pending,
    created: true,
  };
}

/**
 * Reopen an existing lab workspace: verify owner / pending / seal / epoch.
 * Does **not** call `recordWorkspace` and must not bump epoch.
 */
export async function reopenLabWorkspace(
  db: OpeningsSqlDatabase,
  owner: string,
): Promise<LabWorkspaceState> {
  const current = await readControl(db);
  if (current === null) {
    throw new Error('workspace_changed');
  }
  if (current.owner !== owner || current.pending !== null) {
    throw new Error('workspace_changed');
  }
  if (current.epoch !== undefined && (!Number.isSafeInteger(current.epoch) || current.epoch < 1)) {
    throw new Error('workspace_invalid');
  }
  await assertSeal(db);
  const again = await readControl(db);
  if (
    !again ||
    again.owner !== current.owner ||
    again.pending !== current.pending ||
    again.epoch !== current.epoch
  ) {
    throw new Error('workspace_changed');
  }
  return {
    owner: again.owner,
    epoch: again.epoch ?? 0,
    pending: again.pending,
    created: false,
  };
}

/**
 * Intentional lab owner switch (A→B). Requires the live control as `expected`
 * and uses product `recordWorkspace` unchanged.
 */
export async function switchLabWorkspace(
  db: OpeningsSqlDatabase,
  expectedOwner: string,
  nextOwner: string,
): Promise<LabWorkspaceState> {
  const current = await readControl(db);
  if (!current || current.owner !== expectedOwner) {
    throw new Error('workspace_changed');
  }
  await recordWorkspace(db, current, nextOwner, null);
  await assertSeal(db);
  const live = await readControl(db);
  if (!live || live.owner !== nextOwner || live.pending !== null) {
    throw new Error('workspace_invalid');
  }
  return {
    owner: live.owner,
    epoch: live.epoch ?? 0,
    pending: live.pending,
    created: false,
  };
}
