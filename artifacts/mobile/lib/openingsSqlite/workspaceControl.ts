import type { OpeningsSqlDatabase } from './OpeningsSqliteDatabase.ts';

// SQL-only control plane. A pending switch is never proof that the destination owns the rows.
const key = 'workspace.control.v1';
type Control = { epoch?: number; version: 1; owner: string; pending: string | null };

export async function readControl(db: OpeningsSqlDatabase): Promise<Control | null> {
  const row = await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]);
  if (!row) return null;
  const record = JSON.parse(row.value);
  if (
    record?.version !== 1 ||
    (record.epoch !== undefined && (!Number.isSafeInteger(record.epoch) || record.epoch < 0)) ||
    typeof record.owner !== 'string' ||
    !record.owner ||
    !(record.pending === null || (typeof record.pending === 'string' && record.pending))
  )
    throw new Error('workspace_invalid');
  return record;
}

export async function recordWorkspace(
  db: OpeningsSqlDatabase,
  expected: Control | null,
  owner: string,
  pending: string | null,
) {
  await db.withTransaction(async (tx) => {
    const current = await readControl(tx);
    if (
      (expected?.epoch !== undefined && expected.epoch !== current?.epoch) ||
      current?.owner !== expected?.owner ||
      current?.pending !== expected?.pending
    )
      throw new Error('workspace_changed');
    const epoch = (current?.epoch ?? 0) + 1;
    const value = JSON.stringify({ version: 1, owner, pending, epoch });
    if (current) await tx.run('UPDATE meta SET value = ? WHERE key = ?', [value, key]);
    else await tx.run('INSERT INTO meta (key, value) VALUES (?, ?)', [key, value]);
    const check = await readControl(tx);
    if (check?.epoch !== epoch || check?.owner !== owner || check.pending !== pending)
      throw new Error('workspace_invalid');
  });
}
