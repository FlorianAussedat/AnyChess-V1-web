/**
 * Transactional conflict resolution for lot 05E.
 * A decision is refused when the examined versions, remote revision, owner,
 * variant, installation or restore epoch no longer match. Original versions
 * stay in sync_conflicts. A local decision that still needs publication stays
 * pending until the corresponding operations are acknowledged.
 */
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { SqlitePreviewError } from '../errors.ts';
import { assertOwnerSessionActive, type OwnerSessionContext } from '../ownerSessionContext.ts';
import {
  commentsOf,
  librarySpaceId,
  readGameRow,
  storedMoves,
  writeComment,
  writeFolder,
  writeGame,
} from './libraryEntities.ts';
import { readSyncMeta } from './migrate.ts';
import {
  assertSyncScope,
  recordSyncMutation,
  syncPayloadDigest,
  type SyncConflictVersion,
} from './outbox.ts';
import {
  annotationId,
  decodeLibraryPayload,
  encodeDeletePayload,
  encodeLibraryPayload,
  parseAnnotationId,
  type AnnotationPayload,
  type FolderPayload,
  type GamePayload,
} from './payload.ts';
import { LibrarySyncAdapter } from './remote/libraryAdapter.ts';
import { META, metaRange } from './technical.ts';
import { SYNC_META_RESTORE_EPOCH, type SyncEntityKind } from './schema.ts';
import {
  captureConflictBase,
  currentInstallAndEpoch,
  currentVersionIds,
  entityConflictOpen,
  readConflictBase,
  readResolution,
  versionFingerprint,
  writeResolution,
  type ConflictResolutionRecord,
  type ResolutionChoice,
} from './conflictState.ts';
import { copyEntityId, encodeCopy, rewriteAnnotationCopy, rewriteFolderCopy, rewriteGameCopy } from './conflictCopy.ts';
import { tryMerge } from './conflictMerge.ts';

export type ExaminedVersion = { versionId: string; digest: string; revision: number };

export type ResolveConflictInput = {
  ownerId: string;
  entityKind: SyncEntityKind;
  entityId: string;
  choice: ResolutionChoice;
  examined: ExaminedVersion[];
  remoteRevision: number | null;
  restoreEpoch: number;
  installId: string;
  session?: OwnerSessionContext;
};

export type ResolveConflictResult = ConflictResolutionRecord & { replayed: boolean };

let resolutionFault: 'before_commit' | null = null;
export function setConflictResolutionFaultForTests(next: 'before_commit' | null): void {
  resolutionFault = next;
}

function fail(code: string): never {
  throw new SqlitePreviewError(`sqlitepreview_${code}`);
}

async function loadVersions(db: OpeningsSqlDatabase, ownerId: string, appId: string, kind: string, id: string) {
  return db.getAll<SyncConflictVersion>(
    `SELECT * FROM sync_conflicts WHERE owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?
     ORDER BY revision, version_id`,
    [ownerId, appId, kind, id],
  );
}

function pickSide(versions: SyncConflictVersion[], origin: 'local' | 'remote'): SyncConflictVersion | null {
  const rows = versions.filter((v) => (origin === 'remote' ? v.origin === 'remote' : v.origin !== 'remote'));
  return rows[rows.length - 1] ?? null;
}

async function retireHeldOps(db: OpeningsSqlDatabase, ownerId: string, appId: string, kind: string, id: string) {
  await db.run(
    `DELETE FROM sync_outbox
      WHERE owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ? AND status = 'conflict'`,
    [ownerId, appId, kind, id],
  );
}

async function alignBase(db: OpeningsSqlDatabase, ownerId: string, appId: string, kind: string, id: string, remoteRevision: number | null) {
  if (remoteRevision == null) return;
  await db.run(
    `UPDATE sync_entity_state SET base_revision = ?, remote_revision = MAX(COALESCE(remote_revision, 0), ?)
      WHERE owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?`,
    [remoteRevision, remoteRevision, ownerId, appId, kind, id],
  );
}

async function applyVersion(
  adapter: LibrarySyncAdapter, db: OpeningsSqlDatabase, version: SyncConflictVersion,
) {
  await adapter.apply(db, {
    entityKind: version.entity_kind as SyncEntityKind,
    entityId: version.entity_id,
    revision: Number(version.revision),
    changeSeq: 0,
    payloadVersion: 2,
    digest: version.digest,
    payload: version.op_kind === 'delete' ? '' : version.payload,
    deleted: version.op_kind === 'delete',
    originInstallId: '',
    anchor: '',
  });
}

async function recordCurrent(
  db: OpeningsSqlDatabase, ownerId: string, kind: SyncEntityKind, id: string, deleted: boolean, payload: string, parentId?: string | null,
) {
  const state = await db.getFirst<{ local_revision: number; revision_counter: number }>(
    `SELECT local_revision, revision_counter FROM sync_entity_state WHERE owner_id = ? AND entity_kind = ? AND entity_id = ?`,
    [ownerId, kind, id],
  );
  const revision = Math.max(Number(state?.local_revision ?? 0), Number(state?.revision_counter ?? 0), 1);
  return recordSyncMutation(db, {
    ownerId, entityKind: kind, entityId: id, opKind: deleted ? 'delete' : 'update', localRevision: revision, payload, parentId,
  });
}

async function annotationsOfGame(db: OpeningsSqlDatabase, ownerId: string, appId: string, gameId: string) {
  return db.getAll<SyncConflictVersion>(
    `SELECT * FROM sync_conflicts WHERE owner_id = ? AND app_id = ? AND entity_kind = 'annotation' AND entity_id LIKE ?
     ORDER BY entity_id, revision`,
    [ownerId, appId, `${gameId}:%`],
  );
}

async function writeGameWithNotes(
  db: OpeningsSqlDatabase, space: string, game: GamePayload, notes: AnnotationPayload[],
) {
  await writeGame(db, space, game);
  for (const note of notes) await writeComment(db, space, game.id, note.ply, note.comment, note.clock);
}

async function collectNotesForVersion(
  db: OpeningsSqlDatabase, ownerId: string, appId: string, gameId: string, prefer: 'local' | 'remote',
): Promise<AnnotationPayload[]> {
  const space = await librarySpaceId(db);
  const row = await readGameRow(db, space, gameId);
  const notes: AnnotationPayload[] = [];
  if (row) {
    const moves = storedMoves(row.moves_json);
    for (const ply of commentsOf(moves).keys()) {
      const payload = await db.getFirst<{ payload: string }>(
        `SELECT payload FROM sync_conflicts WHERE owner_id = ? AND app_id = ? AND entity_kind = 'annotation' AND entity_id = ?
         ORDER BY CASE WHEN origin ${prefer === 'remote' ? '=' : '!='} 'remote' THEN 0 ELSE 1 END, revision DESC LIMIT 1`,
        [ownerId, appId, annotationId(gameId, ply)],
      );
      if (payload) notes.push(decodeLibraryPayload('annotation', annotationId(gameId, ply), payload.payload) as AnnotationPayload);
    }
  }
  const extras = await annotationsOfGame(db, ownerId, appId, gameId);
  for (const version of extras) {
    if (version.op_kind === 'delete') continue;
    const parsed = parseAnnotationId(version.entity_id);
    if (!parsed || notes.some((n) => n.ply === parsed.ply)) continue;
    if ((prefer === 'remote' && version.origin === 'remote') || (prefer === 'local' && version.origin !== 'remote')) {
      notes.push(decodeLibraryPayload('annotation', version.entity_id, version.payload) as AnnotationPayload);
    }
  }
  return notes;
}

async function createGameCopy(
  db: OpeningsSqlDatabase, ownerId: string, appId: string, resolutionId: string, source: SyncConflictVersion, notes: AnnotationPayload[],
): Promise<string> {
  const copyId = await copyEntityId(resolutionId, source.version_id, 'game');
  const space = await librarySpaceId(db);
  const existing = await readGameRow(db, space, copyId);
  if (existing) return copyId;
  const game = rewriteGameCopy(source.payload, source.entity_id, copyId);
  const copiedNotes = notes.map((note) => rewriteAnnotationCopy(encodeLibraryPayload(note), annotationId(source.entity_id, note.ply), copyId).payload);
  await writeGameWithNotes(db, space, game, copiedNotes);
  await recordCurrent(db, ownerId, 'game', copyId, false, encodeCopy(game), game.folderId);
  for (const note of copiedNotes) {
    await recordCurrent(db, ownerId, 'annotation', annotationId(copyId, note.ply), false, encodeLibraryPayload(note), copyId);
  }
  return copyId;
}

async function createFolderCopy(
  db: OpeningsSqlDatabase, ownerId: string, resolutionId: string, source: SyncConflictVersion,
): Promise<string> {
  const copyId = await copyEntityId(resolutionId, source.version_id, 'folder');
  const space = await librarySpaceId(db);
  const folder = rewriteFolderCopy(source.payload, source.entity_id, copyId);
  await writeFolder(db, space, folder);
  await recordCurrent(db, ownerId, 'folder', copyId, false, encodeCopy(folder), folder.parentId);
  return copyId;
}

async function deleteGameTree(db: OpeningsSqlDatabase, adapter: LibrarySyncAdapter, ownerId: string, gameId: string) {
  const space = await librarySpaceId(db);
  const row = await readGameRow(db, space, gameId);
  if (row) {
    for (const ply of commentsOf(storedMoves(row.moves_json)).keys()) {
      const id = annotationId(gameId, ply);
      await adapter.apply(db, {
        entityKind: 'annotation', entityId: id, revision: 1, changeSeq: 0, payloadVersion: 2,
        digest: await syncPayloadDigest(encodeDeletePayload(id)), payload: '', deleted: true, originInstallId: '', anchor: '',
      });
      await recordCurrent(db, ownerId, 'annotation', id, true, encodeDeletePayload(id), gameId);
    }
  }
  await adapter.apply(db, {
    entityKind: 'game', entityId: gameId, revision: 1, changeSeq: 0, payloadVersion: 2,
    digest: await syncPayloadDigest(encodeDeletePayload(gameId)), payload: '', deleted: true, originInstallId: '', anchor: '',
  });
}

export async function resolveConflict(db: OpeningsSqlDatabase, input: ResolveConflictInput): Promise<ResolveConflictResult> {
  if (input.session) assertOwnerSessionActive(input.session);
  return db.withTransaction(async (tx) => {
    const scope = await assertSyncScope(tx, input.ownerId);
    const { installId, restoreEpoch } = await currentInstallAndEpoch(tx);
    if (installId !== input.installId) fail('conflict_install_mismatch');
    if (restoreEpoch !== input.restoreEpoch) fail('conflict_epoch_mismatch');
    if (input.session && input.session.owner !== input.ownerId) fail('sync_owner_mismatch');

    const versions = await loadVersions(tx, scope.ownerId, scope.appId, input.entityKind, input.entityId);
    if (!versions.length) fail('conflict_missing');
    const ids = versions.map((v) => v.version_id);
    const fingerprint = await versionFingerprint(ids);
    const examinedIds = input.examined.map((v) => v.versionId).sort();
    if (examinedIds.join('\n') !== [...ids].sort().join('\n')) fail('conflict_resolution_stale');
    for (const seen of input.examined) {
      const row = versions.find((v) => v.version_id === seen.versionId);
      if (!row || row.digest !== seen.digest || Number(row.revision) !== seen.revision) fail('conflict_resolution_stale');
      if ((await syncPayloadDigest(row.payload)) !== row.digest) fail('conflict_review_changed');
    }

    const currentRaw = await readSyncMeta(tx, META.current + `${input.entityKind}\n${input.entityId}`);
    const current = currentRaw ? JSON.parse(currentRaw) as { revision: number } : null;
    if ((current?.revision ?? null) !== input.remoteRevision && !(current == null && input.remoteRevision == null)) {
      fail('conflict_resolution_stale');
    }

    const existing = await readResolution(tx, input.entityKind, input.entityId);
    const resolutionId = `res-${fingerprint.slice(0, 24)}`;
    if (existing && existing.id === resolutionId && existing.choice === input.choice && existing.examinedFingerprint === fingerprint) {
      return { ...existing, replayed: true };
    }
    if (existing && existing.status !== 'deferred' && existing.examinedFingerprint === fingerprint) fail('conflict_already_resolved');

    if (input.choice === 'defer') {
      const record: ConflictResolutionRecord = {
        id: resolutionId, entityKind: input.entityKind, entityId: input.entityId, choice: 'defer', status: 'deferred',
        examinedVersionIds: ids, examinedFingerprint: fingerprint, remoteRevision: input.remoteRevision,
        restoreEpoch, installId, copyIds: [], publishOpIds: [], decidedAt: Date.now(),
      };
      await writeResolution(tx, record);
      return { ...record, replayed: false };
    }

    await captureConflictBase(tx, scope.ownerId, scope.appId, input.entityKind, input.entityId);
    const local = pickSide(versions, 'local');
    const remote = pickSide(versions, 'remote');
    if (!local && !remote) fail('conflict_missing');

    const adapter = new LibrarySyncAdapter(input.ownerId);
    const copyIds: string[] = [];
    const publishOpIds: string[] = [];
    let chosen = input.choice === 'keep_remote' ? remote ?? local : local ?? remote;
    if (!chosen) fail('conflict_missing');

    if (input.choice === 'merge') {
      if (!local || !remote) fail('conflict_merge_unavailable');
      const base = await readConflictBase(tx, input.entityKind, input.entityId);
      const merged = tryMerge(input.entityKind, input.entityId, base?.payload ?? null, local.payload, remote.payload, local.op_kind === 'delete', remote.op_kind === 'delete');
      if (!merged.ok) fail(`conflict_merge_${merged.reason}`);
      chosen = { ...local, payload: merged.payload, op_kind: 'update', digest: await syncPayloadDigest(merged.payload) };
    }

    const localDeleted = local?.op_kind === 'delete';
    const remoteDeleted = remote?.op_kind === 'delete';
    const tombstonedIdentity = Boolean(remoteDeleted || (currentRaw && JSON.parse(currentRaw).deleted));

    if (input.choice === 'keep_both') {
      const liveLocal = local && local.op_kind !== 'delete' ? local : null;
      const liveRemote = remote && remote.op_kind !== 'delete' ? remote : null;
      if (input.entityKind === 'annotation') {
        const parsed = parseAnnotationId(input.entityId);
        if (!parsed) fail('conflict_missing');
        const gameLocal = liveLocal ?? liveRemote;
        const gameRemote = liveRemote ?? liveLocal;
        if (!gameLocal || !gameRemote) fail('conflict_missing');
        const space = await librarySpaceId(tx);
        const gameRow = await readGameRow(tx, space, parsed.gameId);
        if (!gameRow) fail('conflict_missing');
        const { gameEntityPayload } = await import('./libraryEntities.ts');
        const gamePayload = await gameEntityPayload(tx, space, gameRow);
        const fakeGame: SyncConflictVersion = { ...gameLocal, entity_kind: 'game', entity_id: parsed.gameId, payload: gamePayload, op_kind: 'update' };
        const localNotes = await collectNotesForVersion(tx, scope.ownerId, scope.appId, parsed.gameId, 'local');
        const remoteNotes = await collectNotesForVersion(tx, scope.ownerId, scope.appId, parsed.gameId, 'remote');
        await writeComment(tx, space, parsed.gameId, parsed.ply, (decodeLibraryPayload('annotation', input.entityId, gameLocal.payload) as AnnotationPayload).comment);
        copyIds.push(await createGameCopy(tx, scope.ownerId, scope.appId, resolutionId, fakeGame, remoteNotes.length ? remoteNotes : localNotes));
      } else if (input.entityKind === 'game') {
        const keep = liveLocal ?? liveRemote;
        const other = liveRemote && liveLocal && liveRemote.version_id !== liveLocal.version_id ? liveRemote : liveRemote ?? liveLocal;
        if (!keep) fail('conflict_missing');
        if (tombstonedIdentity) {
          await deleteGameTree(tx, adapter, input.ownerId, input.entityId);
          const notes = await collectNotesForVersion(tx, scope.ownerId, scope.appId, input.entityId, liveLocal ? 'local' : 'remote');
          copyIds.push(await createGameCopy(tx, scope.ownerId, scope.appId, resolutionId, keep, notes));
        } else {
          const notes = await collectNotesForVersion(tx, scope.ownerId, scope.appId, input.entityId, 'local');
          await applyVersion(adapter, tx, keep);
          for (const note of notes) await writeComment(tx, await librarySpaceId(tx), input.entityId, note.ply, note.comment, note.clock);
          if (other && other.version_id !== keep.version_id) {
            const otherNotes = await collectNotesForVersion(tx, scope.ownerId, scope.appId, input.entityId, other.origin === 'remote' ? 'remote' : 'local');
            copyIds.push(await createGameCopy(tx, scope.ownerId, scope.appId, resolutionId, other, otherNotes));
          }
        }
      } else if (input.entityKind === 'folder') {
        const keep = liveLocal ?? liveRemote;
        const other = liveRemote && liveLocal && liveRemote.digest !== liveLocal.digest ? liveRemote : null;
        if (!keep) fail('conflict_missing');
        if (tombstonedIdentity && keep) {
          await applyVersion(adapter, tx, { ...keep, op_kind: 'delete', payload: encodeDeletePayload(input.entityId) });
          copyIds.push(await createFolderCopy(tx, scope.ownerId, resolutionId, keep));
        } else {
          await applyVersion(adapter, tx, keep);
          if (other) copyIds.push(await createFolderCopy(tx, scope.ownerId, resolutionId, other));
        }
      }
    } else {
      const keepLocalContent = input.choice === 'keep_local' || input.choice === 'merge';
      if (tombstonedIdentity && chosen.op_kind !== 'delete' && keepLocalContent) {
        if (input.entityKind === 'game') {
          await deleteGameTree(tx, adapter, input.ownerId, input.entityId);
          const notes = await collectNotesForVersion(tx, scope.ownerId, scope.appId, input.entityId, 'local');
          copyIds.push(await createGameCopy(tx, scope.ownerId, scope.appId, resolutionId, chosen, notes));
        } else if (input.entityKind === 'folder') {
          await applyVersion(adapter, tx, { ...chosen, op_kind: 'delete', payload: encodeDeletePayload(input.entityId) });
          copyIds.push(await createFolderCopy(tx, scope.ownerId, resolutionId, chosen));
        } else {
          await applyVersion(adapter, tx, chosen);
        }
      } else if (chosen.op_kind === 'delete' && input.entityKind === 'game') {
        await deleteGameTree(tx, adapter, input.ownerId, input.entityId);
      } else {
        await applyVersion(adapter, tx, chosen);
        if (input.entityKind === 'annotation' && chosen.op_kind !== 'delete') {
          const note = decodeLibraryPayload('annotation', input.entityId, chosen.payload) as AnnotationPayload;
          await writeComment(tx, await librarySpaceId(tx), note.gameId, note.ply, note.comment, note.clock);
        }
        if (input.entityKind === 'game' && chosen.op_kind !== 'delete') {
          const notes = await collectNotesForVersion(tx, scope.ownerId, scope.appId, input.entityId, input.choice === 'keep_remote' ? 'remote' : 'local');
          for (const note of notes) await writeComment(tx, await librarySpaceId(tx), input.entityId, note.ply, note.comment, note.clock);
        }
      }
    }

    await retireHeldOps(tx, scope.ownerId, scope.appId, input.entityKind, input.entityId);
    await alignBase(tx, scope.ownerId, scope.appId, input.entityKind, input.entityId, input.remoteRevision);

    const pendingRecord: ConflictResolutionRecord = {
      id: resolutionId, entityKind: input.entityKind, entityId: input.entityId, choice: input.choice,
      status: 'pending_publish',
      examinedVersionIds: ids, examinedFingerprint: fingerprint, remoteRevision: input.remoteRevision,
      restoreEpoch, installId, copyIds, publishOpIds, decidedAt: Date.now(),
    };
    await writeResolution(tx, pendingRecord);

    const space = await librarySpaceId(tx);
    const { readLibraryEntity } = await import('./libraryEntities.ts');
    if (input.entityKind === 'folder') {
      const live = await readLibraryEntity(tx, space, 'folder', input.entityId);
      const parent = live ? (decodeLibraryPayload('folder', input.entityId, live) as FolderPayload).parentId : null;
      const op = await recordCurrent(tx, input.ownerId, 'folder', input.entityId, !live, live ?? encodeDeletePayload(input.entityId), parent);
      if (op) publishOpIds.push(op);
    } else if (input.entityKind === 'game') {
      const live = await readLibraryEntity(tx, space, 'game', input.entityId);
      const op = await recordCurrent(tx, input.ownerId, 'game', input.entityId, !live, live ?? encodeDeletePayload(input.entityId));
      if (op) publishOpIds.push(op);
    } else {
      const live = await readLibraryEntity(tx, space, 'annotation', input.entityId);
      const parsed = parseAnnotationId(input.entityId);
      const op = await recordCurrent(tx, input.ownerId, 'annotation', input.entityId, !live, live ?? encodeDeletePayload(input.entityId), parsed?.gameId);
      if (op) publishOpIds.push(op);
    }

    if (resolutionFault === 'before_commit') fail('conflict_resolution_interrupted');

    const record: ConflictResolutionRecord = { ...pendingRecord, copyIds, publishOpIds, status: 'pending_publish' };
    await writeResolution(tx, record);
    adapter.committed();
    return { ...record, replayed: false };
  });
}

export async function confirmPendingResolutions(db: OpeningsSqlDatabase, ownerId: string): Promise<number> {
  const scope = await assertSyncScope(db, ownerId);
  const rows = await metaRange(db, 'conflict_resolution:', '', 500);
  let confirmed = 0;
  for (const row of rows) {
    const record = JSON.parse(row.value) as ConflictResolutionRecord;
    if (record.status !== 'pending_publish') continue;
    if ((await versionFingerprint(await currentVersionIds(db, scope.ownerId, scope.appId, record.entityKind, record.entityId))) !== record.examinedFingerprint) {
      continue;
    }
    const ids = [...record.publishOpIds];
    let ready = true;
    for (const opId of ids) {
      const op = await db.getFirst<{ status: string }>(`SELECT status FROM sync_outbox WHERE op_id = ?`, [opId]);
      if (!op || op.status !== 'acked') ready = false;
    }
    for (const copyId of record.copyIds) {
      const pending = await db.getFirst<{ n: number }>(
        `SELECT 1 AS n FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND entity_id = ? AND status != 'acked' LIMIT 1`,
        [scope.ownerId, scope.appId, copyId],
      );
      if (pending) ready = false;
    }
    if (!ready) continue;
    await writeResolution(db, { ...record, status: 'confirmed' });
    confirmed++;
  }
  return confirmed;
}

export async function inspectConflict(db: OpeningsSqlDatabase, ownerId: string, kind: SyncEntityKind, id: string) {
  const scope = await assertSyncScope(db, ownerId);
  const versions = await loadVersions(db, scope.ownerId, scope.appId, kind, id);
  const resolution = await readResolution(db, kind, id);
  const open = await entityConflictOpen(db, scope.ownerId, scope.appId, kind, id);
  const currentRaw = await readSyncMeta(db, META.current + `${kind}\n${id}`);
  const epoch = Number((await readSyncMeta(db, SYNC_META_RESTORE_EPOCH)) ?? '0');
  const base = await readConflictBase(db, kind, id);
  return {
    entityKind: kind,
    entityId: id,
    open,
    versions: versions.map(({ payload: _p, owner_id: _o, app_id: _a, ...header }) => header),
    resolution,
    current: currentRaw ? JSON.parse(currentRaw) : null,
    restoreEpoch: epoch,
    ancestorAvailable: Boolean(base),
    distinctContents: new Set(versions.map((v) => v.digest)).size,
  };
}
