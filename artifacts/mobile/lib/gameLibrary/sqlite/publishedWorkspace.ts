import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { readControl, recordWorkspace } from '../../openingsSqlite/workspaceControl.ts';
import { rehearsalKind } from './isolatedRuntime.ts';
import { OpeningsCorpusKeyValueStorage } from '../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import type { ScoreEvent } from '../../openingScore/score.ts';
import { type KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import {
  createPersonalBackup,
  type CreatePersonalBackupResult,
} from '../../personalBackup/createBackup.ts';
import { previewPersonalBackup } from '../../personalBackup/restoreBackup.ts';
import { sha256Hex } from './fingerprints.ts';
import { ANYCHESS_BACKUP_LIMITS } from '../../personalBackup/types.ts';
import { utf8ByteLength } from '../../personalBackup/integrity.ts';
import { requireProof as check } from './historicalLibrary.ts';
import { libraryRoute } from './migrationCoordinator.ts';
import { identity, sourceKey } from './migrationSource.ts';
import { publishedDocument, readSealedMigrationDocument } from './publishedArchive.ts';
import { openPublishedStore } from './publishedStore.ts';

export type FixtureSpace = { owner: string; kv: KeyValueStorage };
export type SafetyCopy = {
  fileText: string;
  generation: number;
  epoch: number;
  workspace: string | null;
  operation: string;
};
export async function checkedLibrary(raw: string, owner: string) {
  const result = await previewPersonalBackup(raw, owner);
  check(result.ok, 'backup_invalid');
  check(!result.preview.accountMismatch, 'owner_changed');
  const text = result.preview.envelope.docs[sourceKey];
  check(typeof text === 'string', 'backup_library_missing');
  return text;
}

async function current(tx: Db, { owner, kv }: FixtureSpace) {
  rehearsalKind(kv);
  const route = await libraryRoute(tx, owner);
  check(route.lock && route.generation, 'backend_invalid');
  const generation = Number(route.generation);
  const workspace = await identity(kv, owner);
  const mutated = await tx.getFirst<{ value: string }>(
    `SELECT value FROM game_library_meta
     WHERE workspace_id=? AND generation=0 AND key='mutation_revision'`,
    [owner],
  );
  // Unchanged generation: archive + title seals remain the backup source.
  if (!mutated?.value) {
    await openPublishedStore(tx, owner, kv);
    const text = await publishedDocument(tx, owner, generation, route.lock, workspace);
    return { operation: route.lock, epoch: route.epoch, generation, workspace, text };
  }
  // After targeted edits, project live SQL through paginated reads + per-game
  // PGN checks. The UI snapshot budget (`library_page_required`) must not
  // truncate or refuse a personal backup of a corpus that product screens
  // already browse by pages. Sealed archives stay the migration proof and
  // only contribute document/game extras that SQL does not store.
  const store = await openPublishedStore(tx, owner, kv);
  const { doc: archived } = await readSealedMigrationDocument(
    tx,
    owner,
    generation,
    route.lock,
    workspace,
  );
  const live = await store.exportLiveLibrary();
  const byId = new Map(
    (archived.games as Array<{ id: string; extra?: unknown }>).map((g) => [g.id, g]),
  );
  const { version: _v, folders: _f, games: _g, syncDeletedIds: _d, ...docExtra } = archived as Record<
    string,
    unknown
  > & {
    version: number;
    folders: unknown;
    games: unknown;
    syncDeletedIds?: unknown;
  };
  const merged = {
    ...docExtra,
    version: 2 as const,
    folders: live.folders,
    games: live.games.map((game) => {
      const prior = byId.get(game.id);
      return prior && Object.prototype.hasOwnProperty.call(prior, 'extra')
        ? { ...game, extra: prior.extra }
        : game;
    }),
    syncDeletedIds: live.syncDeletedIds,
  };
  store.retire();
  const text = JSON.stringify(merged);
  check(utf8ByteLength(text) <= ANYCHESS_BACKUP_LIMITS.maxSingleDocBytes, 'record_too_large');
  return { operation: route.lock, epoch: route.epoch, generation, workspace, text };
}

// One owner-specific memory fixture per space. Never pass raw storage to a
// document writer. The archive reader cannot reach the historical library.
export function backupPublishedFixture(
  db: Db,
  space: FixtureSpace,
  scoreEvents?: ScoreEvent[],
): Promise<SafetyCopy & CreatePersonalBackupResult> {
  return db.withTransaction(async (tx) => {
    const { owner, kv } = space;
    const { text, ...token } = await current(tx, space);
    const { inspectCorpus } = await import('../../storage/runStorageMigrations.ts');
    await inspectCorpus(tx);
    const deny = async () => {
      throw Error('consumer_suspended');
    };
    const corpus = new OpeningsCorpusKeyValueStorage(kv, async () => tx);
    const storage: KeyValueStorage = {
      getAllKeys: () => corpus.getAllKeys(),
      getItem: (key) => (key === sourceKey ? Promise.resolve(text) : corpus.getItem(key)),
      setItem: deny,
      removeItem: deny,
    };
    const backup: CreatePersonalBackupResult = await createPersonalBackup({
      storage,
      omitProfile: true,
      isolatedScoreEvents: scoreEvents,
    });
    check((await checkedLibrary(backup.fileText, owner)) === text, 'digest_mismatch');
    check((await identity(kv, owner)) === token.workspace, 'owner_changed');
    return { ...token, ...backup };
  });
}

// The transaction only changes the active SQL owner. Both KV namespaces stay
// parked in place. A target failure rolls back the epoch as well as the pointer.
export function switchPublishedFixture(
  db: Db,
  from: FixtureSpace,
  expectedEpoch: number,
  to: FixtureSpace,
) {
  return db.withTransaction(async (tx) => {
    check(from.owner !== to.owner && from.kv !== to.kv, 'owner_changed');
    const initial = await current(tx, from);
    check(initial.epoch === expectedEpoch, 'stale_library');
    const control = await readControl(tx);
    check(control && control.owner === from.owner && !control.pending, 'owner_changed');
    await recordWorkspace(tx, control, to.owner, null);
    const target = await current(tx, to);
    const { parkAndLoad } = await import('./parkedCorpus.ts');
    await parkAndLoad(tx, from.owner, to.owner);
    check(
      (await identity(from.kv, from.owner)) === initial.workspace &&
        (await identity(to.kv, to.owner)) === target.workspace,
      'owner_changed',
    );
    check(target.epoch === expectedEpoch + 1, 'stale_library');
    return target.epoch;
  });
}

export async function checkedRestore(owner: string, raw: string, safety: SafetyCopy) {
  const { fileText, epoch, generation, workspace, operation } = safety;
  const document = await checkedLibrary(raw, owner);
  const previous = await checkedLibrary(fileText, owner);
  return {
    document,
    previousDigest: await sha256Hex(previous),
    epoch,
    generation,
    workspace,
    operation,
  };
}
