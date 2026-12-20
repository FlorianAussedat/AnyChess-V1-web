import { DatabaseSync } from 'node:sqlite';

export type CatalogRow = {
  installationId: string;
  owner: string;
  spaceId: string;
  generation: string;
  epoch: number;
  state: string;
};

/** Private session catalog, separate from the business database. Epoch is never restored from a backup. */
export function openSessionCatalog(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS session_catalog (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      installation_id TEXT NOT NULL,
      owner TEXT NOT NULL,
      space_id TEXT NOT NULL,
      generation TEXT NOT NULL,
      epoch INTEGER NOT NULL,
      state TEXT NOT NULL
    );
  `);
  return db;
}

export function readSessionCatalog(db: DatabaseSync): CatalogRow | null {
  const row = db.prepare(
    'SELECT installation_id, owner, space_id, generation, epoch, state FROM session_catalog WHERE id = 1',
  ).get() as
    | {
        installation_id: string;
        owner: string;
        space_id: string;
        generation: string;
        epoch: number;
        state: string;
      }
    | undefined;
  if (!row) return null;
  return {
    installationId: row.installation_id,
    owner: row.owner,
    spaceId: row.space_id,
    generation: row.generation,
    epoch: row.epoch,
    state: row.state,
  };
}

export function writeSessionCatalog(db: DatabaseSync, row: CatalogRow): void {
  db.prepare(
    `INSERT INTO session_catalog (id, installation_id, owner, space_id, generation, epoch, state)
     VALUES (1, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       installation_id = excluded.installation_id,
       owner = excluded.owner,
       space_id = excluded.space_id,
       generation = excluded.generation,
       epoch = excluded.epoch,
       state = excluded.state`,
  ).run(row.installationId, row.owner, row.spaceId, row.generation, row.epoch, row.state);
}
