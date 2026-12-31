/**
 * Transactional conflict resolution for lot 05E.
 * A decision is refused when the examined versions, remote revision, owner,
 * variant, installation or restore epoch no longer match. Original versions
 * stay in sync_conflicts. A local decision that still needs publication stays
 * pending until the corresponding operations are acknowledged.
 */
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { notifyLibraryChanged } from '../../gameLibrary/libraryChanges.ts';
import { SqlitePreviewError } from '../errors.ts';
import { assertOwnerSessionActive, type OwnerSessionContext } from '../ownerSessionContext.ts';
import {
  commentsOf,
  annotationOf,
  payloadTarget,
  readLibraryEntity,
  librarySpaceId,
  readGameRow,
  storedMoves,
  writeComment,
  writeFolder,
  writeGame,
} from './libraryEntities.ts';
import { readSyncMeta, writeSyncMeta } from './migrate.ts';
import {
  assertSyncScope,
  recordSyncMutation,
  syncPayloadDigest,
  syncAckProof,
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

type Header = Omit<SyncConflictVersion, 'payload'>;
async function loadVersions(db: OpeningsSqlDatabase, ownerId: string, appId: string, kind: string, id: string) {
  return db.getAll<Header>(
    `SELECT version_id, owner_id, app_id, entity_kind, entity_id, op_id, op_kind, revision, digest, origin, reason, created_at
       FROM sync_conflicts WHERE owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?
       ORDER BY revision, version_id`,
    [ownerId, appId, kind, id],
  );
}

async function checkedVersion(db: OpeningsSqlDatabase, h: Header): Promise<SyncConflictVersion> {
  const v = await db.getFirst<{ payload: string }>('SELECT payload FROM sync_conflicts WHERE version_id=?', [h.version_id]);
  if (!v || await syncPayloadDigest(v.payload) !== h.digest) fail('conflict_review_changed');
  return { ...h, payload: v.payload };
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
  db: OpeningsSqlDatabase, publication: string[], ownerId: string, kind: SyncEntityKind, id: string, deleted: boolean, payload: string, parentId?: string | null,
) {
  const state = await db.getFirst<{ local_revision: number; revision_counter: number }>(
    `SELECT local_revision, revision_counter FROM sync_entity_state WHERE owner_id = ? AND entity_kind = ? AND entity_id = ?`,
    [ownerId, kind, id],
  );
  const revision = Math.max(Number(state?.local_revision ?? 0), Number(state?.revision_counter ?? 0), 1);
  const op = await recordSyncMutation(db, {
    ownerId, entityKind: kind, entityId: id, opKind: deleted ? 'delete' : 'update', localRevision: revision, payload, parentId,
  });
  if (!op) fail('conflict_not_armed');
  publication.push(op);
}

async function annotationsOfGame(db: OpeningsSqlDatabase, ownerId: string, appId: string, gameId: string) {
  const prefix = gameId + ':';
  return db.getAll<Header>(
    `SELECT version_id,owner_id,app_id,entity_kind,entity_id,op_id,op_kind,revision,digest,origin,reason,created_at FROM sync_conflicts WHERE owner_id = ? AND app_id = ? AND entity_kind = 'annotation'
       AND substr(entity_id, 1, length(?)) = ? ORDER BY entity_id, revision DESC, version_id DESC`,
    [ownerId, appId, prefix, prefix],
  );
}

async function writeGameWithNotes(
  db: OpeningsSqlDatabase, space: string, game: GamePayload, notes: AnnotationPayload[],
) {
  await writeGame(db, space, game);
  for (const note of notes) await writeComment(db, space, game.id, note.ply, note.comment, note.clock);
}

/** Capture shared comments before replacing the game. A conflicting version
 * overrides only its own ply and only on the matching line. */
async function collectNotesForVersion(
  db: OpeningsSqlDatabase, ownerId: string, appId: string, gameId: string, prefer: 'local' | 'remote',
  game?: GamePayload, recoverDigest?: string,
): Promise<AnnotationPayload[]> {
  const space = await librarySpaceId(db);
  const row = await readGameRow(db, space, gameId);
  const notes = new Map<number, AnnotationPayload>();
  if (row) {
    const moves = storedMoves(row.moves_json);
    for (const ply of commentsOf(moves).keys()) {
      const note = await annotationOf(gameId, row.initial_fen, moves, ply);
      if (note) notes.set(ply, note);
    }
  }
  if (recoverDigest) {
    const prefix = META.savedNote + gameId + ':';
    let after = '';
    for (;;) {
      const page = await metaRange(db, prefix, after, 10);
      for (const r of page) {
        after = r.key;
        const saved = JSON.parse(r.value);
        if (saved.parentDigest !== recoverDigest) continue;
        const note = decodeLibraryPayload('annotation', r.key.slice(META.savedNote.length), saved.payload) as AnnotationPayload;
        if (!notes.has(note.ply)) notes.set(note.ply, note);
      }
      if (page.length < 10) break;
    }
  }
  const seen = new Set<number>();
  for (const v of await annotationsOfGame(db, ownerId, appId, gameId)) {
    if ((v.origin === 'remote') !== (prefer === 'remote')) continue;
    const parsed = parseAnnotationId(v.entity_id);
    if (!parsed || seen.has(parsed.ply)) continue;
    if (!(await entityConflictOpen(db, ownerId, appId, 'annotation', v.entity_id))) continue;
    seen.add(parsed.ply);
    if (v.op_kind === 'delete') notes.delete(parsed.ply);
    else {
      notes.set(parsed.ply, decodeLibraryPayload('annotation', v.entity_id, (await checkedVersion(db, v)).payload) as AnnotationPayload);
    }
  }
  const result: AnnotationPayload[] = [];
  for (const n of notes.values()) {
    if (!game || await payloadTarget(game, n.ply) === n.target) result.push(n);
  }
  return result.sort((a, b) => a.ply - b.ply);
}

async function createGameCopy(
  db: OpeningsSqlDatabase, publication: string[], ownerId: string, source: SyncConflictVersion, notes: AnnotationPayload[],
): Promise<string> {
  // Two devices retaining the same original remote game must agree on
  // the identity, even when their respective local edits differ.
  const content = await syncPayloadDigest(JSON.stringify([source.payload, notes]));
  const copyId = await copyEntityId(source.entity_id, content, 'game');
  const space = await librarySpaceId(db);
  const existing = await readGameRow(db, space, copyId);
  if (existing) fail('conflict_copy_exists');
  const game = rewriteGameCopy(source.payload, source.entity_id, copyId);
  const copiedNotes = notes.map((note) => rewriteAnnotationCopy(encodeLibraryPayload(note), annotationId(source.entity_id, note.ply), copyId).payload);
  await writeGameWithNotes(db, space, game, copiedNotes);
  await recordCurrent(db, publication, ownerId, 'game', copyId, false, encodeCopy(game), game.folderId);
  for (const note of copiedNotes) {
    await recordCurrent(db, publication, ownerId, 'annotation', annotationId(copyId, note.ply), false, encodeLibraryPayload(note), copyId);
  }
  return copyId;
}

async function createFolderCopy(
  db: OpeningsSqlDatabase, publication: string[], ownerId: string, resolutionId: string, source: SyncConflictVersion,
): Promise<string> {
  const copyId = await copyEntityId(resolutionId, source.version_id, 'folder');
  const space = await librarySpaceId(db);
  const folder = rewriteFolderCopy(source.payload, source.entity_id, copyId);
  await writeFolder(db, space, folder);
  await recordCurrent(db, publication, ownerId, 'folder', copyId, false, encodeCopy(folder), folder.parentId);
  return copyId;
}

async function deleteGameTree(db: OpeningsSqlDatabase, publication: string[], adapter: LibrarySyncAdapter, ownerId: string, gameId: string) {
  const space = await librarySpaceId(db);
  const row = await readGameRow(db, space, gameId);
  if (row) {
    for (const ply of commentsOf(storedMoves(row.moves_json)).keys()) {
      const id = annotationId(gameId, ply);
      await adapter.apply(db, {
        entityKind: 'annotation', entityId: id, revision: 1, changeSeq: 0, payloadVersion: 2,
        digest: await syncPayloadDigest(encodeDeletePayload(id)), payload: '', deleted: true, originInstallId: '', anchor: '',
      });
      await recordCurrent(db, publication, ownerId, 'annotation', id, true, encodeDeletePayload(id), gameId);
    }
  }
  await adapter.apply(db, {
    entityKind: 'game', entityId: gameId, revision: 1, changeSeq: 0, payloadVersion: 2,
    digest: await syncPayloadDigest(encodeDeletePayload(gameId)), payload: '', deleted: true, originInstallId: '', anchor: '',
  });
}

export async function resolveConflict(db: OpeningsSqlDatabase, input: ResolveConflictInput): Promise<ResolveConflictResult> {
  if (input.session) assertOwnerSessionActive(input.session);
  const result = await db.withTransaction(async (tx) => {
    const scope = await assertSyncScope(tx, input.ownerId);
    const { installId, restoreEpoch } = await currentInstallAndEpoch(tx);
    if (installId !== input.installId) fail('conflict_install_mismatch');
    if (restoreEpoch !== input.restoreEpoch) fail('conflict_epoch_mismatch');
    if (input.session) assertOwnerSessionActive(input.session);
    if (input.session && input.session.owner !== input.ownerId) fail('sync_owner_mismatch');

    const headers = await loadVersions(tx, scope.ownerId, scope.appId, input.entityKind, input.entityId);
    if (!headers.length) fail('conflict_missing');
    const ids = headers.map((v) => v.version_id);
    const fingerprint = await versionFingerprint(ids);
    const examinedIds = input.examined.map((v) => v.versionId).sort();
    if (examinedIds.join('\n') !== [...ids].sort().join('\n')) fail('conflict_resolution_stale');
    const byId = new Map(headers.map(h => [h.version_id, h]));
    for (const seen of input.examined) {
      const row = byId.get(seen.versionId);
      if (!row || row.digest !== seen.digest || Number(row.revision) !== seen.revision) fail('conflict_resolution_stale');

    }

    const currentRaw = await readSyncMeta(tx, META.current + `${input.entityKind}\n${input.entityId}`);
    const current = currentRaw ? JSON.parse(currentRaw) as { revision: number } : null;
    if ((current?.revision ?? null) !== input.remoteRevision && !(current == null && input.remoteRevision == null)) {
      fail('conflict_resolution_stale');
    }

    const existing = await readResolution(tx, input.entityKind, input.entityId);
    if (input.session) assertOwnerSessionActive(input.session);
    if (existing?.status === 'pending_publish' &&
        (existing.installId !== installId || existing.restoreEpoch !== restoreEpoch)) fail('conflict_resolution_stale');
    const resolutionId = `res-${fingerprint.slice(0, 24)}`;
    if (existing && existing.id === resolutionId && existing.choice === input.choice && existing.examinedFingerprint === fingerprint) {
      return { ...existing, replayed: true };
    }
    if (existing && existing.status !== 'deferred' && existing.examinedFingerprint === fingerprint) fail('conflict_already_resolved');

    if (input.choice === 'defer') {
      const record: ConflictResolutionRecord = {
        id: resolutionId, entityKind: input.entityKind, entityId: input.entityId, choice: 'defer', status: 'deferred',
        previouslyResolved: existing?.status === 'confirmed' ? existing.examinedVersionIds : existing?.previouslyResolved,
        examinedVersionIds: ids, examinedFingerprint: fingerprint, remoteRevision: input.remoteRevision,
        restoreEpoch, installId, copyIds: [], publishOpIds: [], decidedAt: Date.now(),
      };
      await writeResolution(tx, record);
      if (input.session) assertOwnerSessionActive(input.session);
      return { ...record, replayed: false };
    }

    // Never silently narrow a many-way decision to the last two rows.
    const previous = new Set(existing?.status === 'confirmed' ? existing.examinedVersionIds : existing?.previouslyResolved ?? []);
    const active = headers.filter(h => !previous.has(h.version_id));
    if (active.length > 2 || (active.length === 2 && (active[0]!.origin === 'remote') === (active[1]!.origin === 'remote'))) {
      fail('conflict_multiple_versions');
    }
    const versions: SyncConflictVersion[] = [];
    for (const h of active) versions.push(await checkedVersion(tx, h));
    if (input.session) assertOwnerSessionActive(input.session);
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
      const state = await tx.getFirst<{ base_revision: number }>(
        'SELECT base_revision FROM sync_entity_state WHERE owner_id=? AND app_id=? AND entity_kind=? AND entity_id=?',
        [scope.ownerId, scope.appId, input.entityKind, input.entityId]);
      if (!base || base.revision !== state?.base_revision) fail('conflict_merge_ancestor_missing');
      const merged = tryMerge(input.entityKind, input.entityId, base?.payload ?? null, local.payload, remote.payload, local.op_kind === 'delete', remote.op_kind === 'delete');
      if (!merged.ok) fail(`conflict_merge_${merged.reason}`);
      chosen = { ...local, payload: merged.payload, op_kind: 'update', digest: await syncPayloadDigest(merged.payload) };
    }

    if ((input.choice === 'keep_local' && !local) || (input.choice === 'keep_remote' && !remote)) fail('conflict_missing_side');
    const localDeleted = local?.op_kind === 'delete';
    const remoteDeleted = remote?.op_kind === 'delete';
    const tombstonedIdentity = Boolean(remoteDeleted || (currentRaw && JSON.parse(currentRaw).deleted));

    const related: ConflictResolutionRecord[] = [];
    if (input.entityKind === 'game') {
      const gameId = input.entityId;
      const space = await librarySpaceId(tx);
      const keep = input.choice === 'keep_both'
        ? [local, remote].find(v => v && v.op_kind !== 'delete') : chosen;
      if (!keep) fail('conflict_missing');
      const snapshot = async (v: SyncConflictVersion) => {
        const game = decodeLibraryPayload('game', gameId, v.payload) as GamePayload;
        const notes = await collectNotesForVersion(tx, scope.ownerId, scope.appId, gameId,
          v.origin === 'remote' ? 'remote' : 'local', game, tombstonedIdentity ? v.digest : undefined);
        return { game, notes };
      };
      if (keep.op_kind === 'delete') {
        await deleteGameTree(tx, publishOpIds, adapter, input.ownerId, gameId);
      } else {
        const { game, notes } = await snapshot(keep);
        if (tombstonedIdentity || (localDeleted && input.choice === 'keep_both')) {
          await deleteGameTree(tx, publishOpIds, adapter, input.ownerId, gameId);
          copyIds.push(await createGameCopy(tx, publishOpIds, scope.ownerId, keep, notes));
        } else {
          if (input.choice === 'keep_both' && remote && remote !== keep && !remoteDeleted) {
            const other = await snapshot(remote);
            copyIds.push(await createGameCopy(tx, publishOpIds, scope.ownerId, remote, other.notes));
          }
          // Clear incompatible projections before writeGame enforces the shared prefix.
          const before = await readGameRow(tx, space, gameId);
          const old = before ? storedMoves(before.moves_json) : [];
          const changed = new Set<number>();
          if (before) for (const ply of commentsOf(old).keys()) {
            const n = await annotationOf(gameId, before.initial_fen, old, ply);
            if (n && await payloadTarget(game, ply) !== n.target) {
              await writeComment(tx, space, gameId, ply, null);
              changed.add(ply);
            }
          }
          // Only a one-sided, target-bound child belongs to this decision.
          // Independent competing annotations must keep their own review.
          for (const child of await annotationsOfGame(tx, scope.ownerId, scope.appId, gameId)) {
            if (child.origin !== 'remote' || child.op_kind === 'delete' ||
                !['target_mismatch','move_missing'].includes(child.reason)) continue;
            const id = child.entity_id;
            if (!(await entityConflictOpen(tx, scope.ownerId, scope.appId, 'annotation', id))) continue;
            const childIds = await currentVersionIds(tx, scope.ownerId, scope.appId, 'annotation', id);
            if (childIds.length !== 1 || !remote || remoteDeleted) fail('conflict_review_children');
            const n = decodeLibraryPayload('annotation', id, (await checkedVersion(tx, child)).payload) as AnnotationPayload;
            const original = decodeLibraryPayload('game', gameId, remote.payload) as GamePayload;
            if (await payloadTarget(original, n.ply) !== n.target) fail('conflict_review_children');
            const childRecord: ConflictResolutionRecord = {
              id: resolutionId, entityKind: 'annotation', entityId: id, choice: input.choice, status: 'pending_publish',
              examinedVersionIds: childIds, examinedFingerprint: await versionFingerprint(childIds),
              remoteRevision: child.revision, restoreEpoch, installId, copyIds, publishOpIds, decidedAt: Date.now(),
            };
            related.push(childRecord);
            await writeResolution(tx, childRecord);
            changed.add(n.ply);
          }
          await writeGameWithNotes(tx, space, game, notes);
          for (const ply of changed) {
            const id = annotationId(gameId, ply);
            const live = await readLibraryEntity(tx, space, 'annotation', id);
            const remoteChild = related.find(r => r.entityId === id);
            // A fresh remote-only annotation may not have a state row yet.
            await recordCurrent(tx, publishOpIds, input.ownerId, 'annotation', id, !live, live ?? encodeDeletePayload(id), gameId);
            if (remoteChild) {
              await alignBase(tx, scope.ownerId, scope.appId, 'annotation', id, remoteChild.remoteRevision);
              await tx.run("UPDATE sync_outbox SET base_revision=? WHERE op_id=? AND attempt_count=0 AND status='pending'",
                [remoteChild.remoteRevision, publishOpIds[publishOpIds.length - 1]!]);
            }
          }
        }
      }
    } else if (input.choice === 'keep_both') {
      const liveLocal = local && local.op_kind !== 'delete' ? local : null;
      const liveRemote = remote && remote.op_kind !== 'delete' ? remote : null;
      if (input.entityKind === 'annotation') {
        const parsed = parseAnnotationId(input.entityId);
        if (!parsed) fail('conflict_missing');
        if (!liveLocal || !liveRemote) fail('conflict_review_children');
        const gameLocal = liveLocal;
        const gameRemote = liveRemote;
        const space = await librarySpaceId(tx);
        const gameRow = await readGameRow(tx, space, parsed.gameId);
        if (!gameRow) fail('conflict_missing');
        const { gameEntityPayload } = await import('./libraryEntities.ts');
        const gamePayload = await gameEntityPayload(tx, space, gameRow);
        const fakeGame: SyncConflictVersion = { ...gameLocal, entity_kind: 'game', entity_id: parsed.gameId, payload: gamePayload, op_kind: 'update' };
        const targetGame = decodeLibraryPayload('game', parsed.gameId, gamePayload) as GamePayload;
        for (const v of [gameLocal, gameRemote]) {
          const note = decodeLibraryPayload('annotation', input.entityId, v.payload) as AnnotationPayload;
          if (await payloadTarget(targetGame, parsed.ply) !== note.target) fail('annotation_target_mismatch');
        }
        const remoteNotes = await collectNotesForVersion(tx, scope.ownerId, scope.appId, parsed.gameId, 'remote', targetGame);
        await applyVersion(adapter, tx, gameLocal);
        copyIds.push(await createGameCopy(tx, publishOpIds, scope.ownerId, fakeGame, remoteNotes));
      } else if (input.entityKind === 'folder') {
        const keep = liveLocal ?? liveRemote;
        const other = liveRemote && liveLocal && liveRemote.digest !== liveLocal.digest ? liveRemote : null;
        if (!keep) fail('conflict_missing');
        if (tombstonedIdentity && keep) {
          await applyVersion(adapter, tx, { ...keep, op_kind: 'delete', payload: encodeDeletePayload(input.entityId) });
          copyIds.push(await createFolderCopy(tx, publishOpIds, scope.ownerId, resolutionId, keep));
        } else {
          await applyVersion(adapter, tx, keep);
          if (other) copyIds.push(await createFolderCopy(tx, publishOpIds, scope.ownerId, resolutionId, other));
        }
      }
    } else {
      const keepLocalContent = input.choice === 'keep_local' || input.choice === 'merge';
      if (tombstonedIdentity && chosen.op_kind !== 'delete' && keepLocalContent) {
        if (input.entityKind === 'folder') {
          await applyVersion(adapter, tx, { ...chosen, op_kind: 'delete', payload: encodeDeletePayload(input.entityId) });
          copyIds.push(await createFolderCopy(tx, publishOpIds, scope.ownerId, resolutionId, chosen));
        } else {
          await applyVersion(adapter, tx, chosen);
        }
      } else {
        await applyVersion(adapter, tx, chosen);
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

    if (input.entityKind === 'folder') {
      const live = await readLibraryEntity(tx, space, 'folder', input.entityId);
      const parent = live ? (decodeLibraryPayload('folder', input.entityId, live) as FolderPayload).parentId : null;
      await recordCurrent(tx, publishOpIds, input.ownerId, 'folder', input.entityId, !live, live ?? encodeDeletePayload(input.entityId), parent);
    } else if (input.entityKind === 'game') {
      const live = await readLibraryEntity(tx, space, 'game', input.entityId);
      await recordCurrent(tx, publishOpIds, input.ownerId, 'game', input.entityId, !live, live ?? encodeDeletePayload(input.entityId));
    } else {
      const live = await readLibraryEntity(tx, space, 'annotation', input.entityId);
      const parsed = parseAnnotationId(input.entityId);
      await recordCurrent(tx, publishOpIds, input.ownerId, 'annotation', input.entityId, !live, live ?? encodeDeletePayload(input.entityId), parsed?.gameId);
    }

    if (resolutionFault === 'before_commit') fail('conflict_resolution_interrupted');

    const publication = [];
    for (const id of new Set(publishOpIds)) {
      const row = await tx.getFirst<{ digest: string }>('SELECT digest FROM sync_outbox WHERE op_id=?', [id]);
      if (!row) fail('conflict_operation_missing');
      publication.push({ id, digest: row.digest });
      await writeSyncMeta(tx, META.obligation + id, resolutionId);
    }
    const record: ConflictResolutionRecord = { ...pendingRecord, copyIds, publishOpIds, publication, status: 'pending_publish' };
    await writeResolution(tx, record);
    for (const child of related) await writeResolution(tx, { ...child, publication });
    if (input.session) assertOwnerSessionActive(input.session);
    return { ...record, replayed: false };
  });
  if (!result.replayed && result.status !== 'deferred') notifyLibraryChanged(input.ownerId);
  return result;
}

export async function confirmPendingResolutions(db: OpeningsSqlDatabase, ownerId: string): Promise<number> {
  const scope = await assertSyncScope(db, ownerId);
  let confirmed = 0;
  let cursor = '';
  for (;;) {
    const rows = await metaRange(db, META.resolution, cursor, 50);
    for (const row of rows) {
      cursor = row.key;
      const candidate = JSON.parse(row.value) as ConflictResolutionRecord;
      if (candidate.status !== 'pending_publish') continue;
      confirmed += await db.withTransaction(async tx => {
        const record = await readResolution(tx, candidate.entityKind, candidate.entityId);
        if (!record || record.status !== 'pending_publish' || record.id !== candidate.id) return 0;
        const identity = await currentInstallAndEpoch(tx);
        if (record.installId !== identity.installId || record.restoreEpoch !== identity.restoreEpoch) return 0;
        if (await versionFingerprint(await currentVersionIds(tx, ownerId, scope.appId, record.entityKind, record.entityId)) !== record.examinedFingerprint) return 0;
        // Legacy decisions lacking a complete manifest cannot be proven complete.
        if (!record.publication?.length) return 0;
        for (const { id, digest } of record.publication) {
          const op = await tx.getFirst<{ digest: string; ack_proof: string }>(
            "SELECT digest, ack_proof FROM sync_outbox WHERE owner_id=? AND app_id=? AND op_id=? AND status='acked'",
            [ownerId, scope.appId, id]);
          if (op?.digest !== digest || op.ack_proof !== syncAckProof({ op_id: id, digest })) return 0;
        }
        await writeResolution(tx, { ...record, status: 'confirmed' });
        for (const { id } of record.publication) await tx.run('DELETE FROM sync_meta WHERE key=? AND value=?', [META.obligation + id, record.id]);
        return 1;
      });
    }
    if (rows.length < 50) break;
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
  const state = base && await db.getFirst<{ base_revision: number }>(
    'SELECT base_revision FROM sync_entity_state WHERE owner_id=? AND app_id=? AND entity_kind=? AND entity_id=?',
    [ownerId, scope.appId, kind, id]);
  const covered = new Set(resolution?.status === 'confirmed' ? resolution.examinedVersionIds : resolution?.previouslyResolved);
  const active = versions.filter(v => !covered.has(v.version_id));
  const needsSelection = active.length > 2 ||
    (active.length === 2 && (active[0]!.origin === 'remote') === (active[1]!.origin === 'remote'));
  return {
    entityKind: kind,
    entityId: id,
    open,
    versions: versions.map(({ owner_id: _o, app_id: _a, ...header }) => header),
    resolution,
    current: currentRaw ? JSON.parse(currentRaw) : null,
    restoreEpoch: epoch,
    needsSelection,
    ancestorAvailable: Boolean(base && base.revision === state?.base_revision),
    distinctContents: new Set(versions.map((v) => v.digest)).size,
  };
}
