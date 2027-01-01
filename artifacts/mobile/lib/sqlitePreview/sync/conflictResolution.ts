/**
 * Transactional conflict resolution for lot 05E.
 * A decision is refused when the examined versions, remote revision, owner,
 * variant, installation or restore epoch no longer match. Original versions
 * stay in sync_conflicts. A local decision that still needs publication stays
 * pending until the corresponding operations are acknowledged.
 */
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { UNFILED_GAME_FOLDER_ID } from '../../gameLibrary/unfiledFolder.ts';
import { notifyLibraryChanged } from '../../gameLibrary/libraryChanges.ts';
import { SqlitePreviewError } from '../errors.ts';
import { assertOwnerSessionActive, type OwnerSessionContext } from '../ownerSessionContext.ts';
import {
  LIBRARY_GENERATION, ensureUnfiledRow, readFolderRow,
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
  type SyncConflictVersion, type SyncOutboxRow,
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
  /** Required at the client boundary. Older local fixtures call the primitive directly. */
  reviewToken?: string;
  /** Explicit selection from recoverableComments. An empty list discards them. */
  recoverCommentPlies?: number[];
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
  // Re-examining an accepted write after restore needs a local projection,
  // not a second remote mutation. Only receipts in this draft qualify.
  const accepted = await db.getFirst<{op_id:string;digest:string;ack_proof:string}>(
    "SELECT op_id,digest,ack_proof FROM sync_outbox WHERE owner_id=? AND entity_kind=? AND entity_id=? AND status='acked' ORDER BY seq DESC LIMIT 1",
    [ownerId,kind,id]);
  if (accepted && publication.includes(accepted.op_id) && accepted.digest===await syncPayloadDigest(payload) &&
      accepted.ack_proof===syncAckProof(accepted)) {
    // Lookup advanced the remote revision while the restored projection
    // still described the backup. The reviewed content is now live.
    await db.run(
      'UPDATE sync_entity_state SET digest=?, deleted=?, updated_at=? WHERE owner_id=? AND entity_kind=? AND entity_id=?',
      [accepted.digest, deleted ? 1 : 0, Date.now(), ownerId, kind, id],
    );
    return accepted.op_id;
  }
  if (deleted && !parentId) {
    const tomb = await db.getFirst<{parent_id:string|null}>(
      'SELECT parent_id FROM sync_tombstones WHERE owner_id=? AND entity_kind=? AND entity_id=?',[ownerId,kind,id]);
    parentId=tomb?.parent_id;
  }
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
  return op;
}

async function annotationsOfGame(db: OpeningsSqlDatabase, ownerId: string, appId: string, gameId: string) {
  const prefix = gameId + ':';
  return db.getAll<Header>(
    `SELECT version_id,owner_id,app_id,entity_kind,entity_id,op_id,op_kind,revision,digest,origin,reason,created_at FROM sync_conflicts WHERE owner_id = ? AND app_id = ? AND entity_kind = 'annotation'
       AND substr(entity_id, 1, length(?)) = ? ORDER BY entity_id, revision DESC, version_id DESC`,
    [ownerId, appId, prefix, prefix],
  );
}

// These tombstones arrived before any local change. They could represent
// independent deletions. Never add their contents to a copy by default.
async function recoverableComments(db: OpeningsSqlDatabase, owner: string, app: string, game: string) {
  const rows = await db.getAll<{ entity_id: string; remote_revision: number; value: string }>(
    `SELECT s.entity_id, s.remote_revision, m.value FROM sync_entity_state s
      JOIN sync_meta m ON m.key = ? || s.entity_id
      WHERE s.owner_id=? AND s.app_id=? AND s.entity_kind='annotation' AND s.deleted=1
        AND s.entity_id>=? AND s.entity_id<? ORDER BY s.entity_id`,
    [META.savedNote, owner, app, game + ':', game + ';'],
  );
  const epoch = (await currentInstallAndEpoch(db)).restoreEpoch;
  const notes: AnnotationPayload[] = [];
  for (const row of rows) {
    const saved = JSON.parse(row.value);
    if (saved.reviewOnly && saved.epoch === epoch && saved.deletionRevision === row.remote_revision) {
      notes.push(decodeLibraryPayload('annotation', row.entity_id, saved.payload) as AnnotationPayload);
    }
  }
  return notes;
}

async function childReviewToken(db:OpeningsSqlDatabase,owner:string,app:string,kind:string,id:string) {
  const game = kind==='game'?id:kind==='annotation'?parseAnnotationId(id)?.gameId:null;
  if (!game) return '';
  const versions = await annotationsOfGame(db,owner,app,game);
  const prefix = game + ':';
  const states = await db.getAll<{entity_id:string;digest:string;local_revision:number;remote_revision:number}>(
    `SELECT entity_id,digest,local_revision,remote_revision FROM sync_entity_state
      WHERE owner_id=? AND app_id=? AND entity_kind='annotation' AND entity_id>=? AND entity_id<? ORDER BY entity_id`,
    [owner,app,prefix,game+';']);
  const capture = await readSyncMeta(db,META.savedNote+game+':local');
  const removed = kind === 'game' ? await recoverableComments(db,owner,app,game) : [];
  return syncPayloadDigest(JSON.stringify([versions.map(v=>[v.version_id,v.digest]),states,capture,removed]));
}

async function openChildren(db: OpeningsSqlDatabase, owner: string, app: string, gameId: string) {
  const groups = new Map<string,Header[]>();
  for (const h of await annotationsOfGame(db,owner,app,gameId)) {
    if (!groups.has(h.entity_id)) groups.set(h.entity_id,[]);
    groups.get(h.entity_id)!.push(h);
  }
  const result: Header[][] = [];
  for (const [id, rows] of groups) {
    if (!await entityConflictOpen(db,owner,app,'annotation',id)) continue;
    const previous = await readResolution(db,'annotation',id);
    const active = distinctActive(rows, previous);
    if (!active.length || active.length > 2 ||
        new Set(active.map(v=>v.origin==='remote')).size !== active.length) fail('conflict_review_children');
    result.push(active);
  }
  return result;
}

async function safeFolder(db: OpeningsSqlDatabase, space: string, id: string | null) {
  if (!id || id === UNFILED_GAME_FOLDER_ID) return id;
  const current = await readSyncMeta(db, META.current + 'folder\n' + id);
  if ((current && JSON.parse(current).deleted) || !await readFolderRow(db,space,id) ||
      await db.getFirst("SELECT 1 FROM sync_tombstones WHERE entity_kind='folder' AND entity_id=?", [id])) return UNFILED_GAME_FOLDER_ID;
  return id;
}

async function detachChildren(db: OpeningsSqlDatabase, space: string, owner: string, app: string, id: string, publication:string[]) {
  await ensureUnfiledRow(db,space);
  for (const kind of ['game','folder'] as const) {
    const table = kind === 'game' ? 'games' : 'game_folders';
    const field = kind === 'game' ? 'folder_id' : 'parent_id';
    const dest = kind === 'game' ? UNFILED_GAME_FOLDER_ID : null;
    const children = await db.getAll<{id:string}>(`SELECT id FROM ${table} WHERE workspace_id=? AND generation=? AND ${field}=?`,[space,LIBRARY_GENERATION,id]);
    for (const child of children) {
      await db.run(`UPDATE ${table} SET ${field}=?, revision=revision+1 WHERE workspace_id=? AND generation=? AND id=?`,[dest,space,LIBRARY_GENERATION,child.id]);
      // A child awaiting review retains its original versions and owns its publication.
      if (await entityConflictOpen(db,owner,app,kind,child.id)) continue;
      const live = await readLibraryEntity(db,space,kind,child.id);
      if (!live) fail('conflict_review_children');
      await recordCurrent(db,publication,owner,kind,child.id,false,live,dest);
    }
  }
}

async function writeGameWithNotes(
  db: OpeningsSqlDatabase, space: string, game: GamePayload, notes: AnnotationPayload[],
) {
  await writeGame(db, space, game);
  for (const note of notes) await writeComment(db, space, game.id, note.ply, note.comment, note.clock);
}

/** Capture shared comments before replacing the game. A conflicting version
 * overrides only its own ply and only on the matching line. */
async function localDeletionNotes(db: OpeningsSqlDatabase, deletion: Header) {
  const raw = await readSyncMeta(db,META.savedNote+deletion.entity_id+':local');
  if (!raw || !deletion.op_id) fail('conflict_review_children');
  const saved = JSON.parse(raw) as {notes:string[];excluded:number[];digest:string};
  if (!Array.isArray(saved.notes) ||
      await syncPayloadDigest(JSON.stringify([deletion.op_id,deletion.revision,saved.notes,saved.excluded])) !== saved.digest) {
    fail('conflict_review_children');
  }
  return saved.notes.map(payload=>{
    const id = annotationId(deletion.entity_id,JSON.parse(payload).ply);
    return decodeLibraryPayload('annotation',id,payload) as AnnotationPayload;
  }).filter(note => !saved.excluded.includes(note.ply));
}

async function collectNotesForVersion(
  db: OpeningsSqlDatabase, ownerId: string, appId: string, gameId: string, prefer: 'local' | 'remote',
  game?: GamePayload, recoverDigest?: string, deletion?: Header,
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
  if (deletion) {
    for (const note of await localDeletionNotes(db,deletion)) notes.set(note.ply,note);
  }
  if (recoverDigest) {
    const prefix = META.savedNote + gameId + ':';
    const epoch = (await currentInstallAndEpoch(db)).restoreEpoch;
    const parent = await db.getFirst<{local_revision:number}>(
      "SELECT local_revision FROM sync_entity_state WHERE owner_id=? AND app_id=? AND entity_kind='game' AND entity_id=?",
      [ownerId,appId,gameId]);
    let after = '';
    for (;;) {
      const page = await metaRange(db, prefix, after, 10);
      for (const r of page) {
        after = r.key;
        const saved = JSON.parse(r.value);
        if (saved.reviewOnly || saved.parentDigest !== recoverDigest || saved.epoch !== epoch || saved.parentRevision !== parent?.local_revision) continue;
        const childId = r.key.slice(META.savedNote.length);
        if (!await db.getFirst("SELECT 1 FROM sync_entity_state WHERE owner_id=? AND app_id=? AND entity_kind='annotation' AND entity_id=? AND deleted=1 AND remote_revision=?",
          [ownerId,appId,childId,saved.deletionRevision])) continue;
        const note = decodeLibraryPayload('annotation', r.key.slice(META.savedNote.length), saved.payload) as AnnotationPayload;
        if (!notes.has(note.ply)) notes.set(note.ply, note);
      }
      if (page.length < 10) break;
    }
  }
  for (const group of await openChildren(db,ownerId,appId,gameId)) {
    const v = group.find(v => (v.origin === 'remote') === (prefer === 'remote'));
    if (!v) continue;
    const parsed = parseAnnotationId(v.entity_id);
    if (!parsed) fail('conflict_review_children');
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
  const space = await librarySpaceId(db);
  let copyId = await copyEntityId(source.entity_id, content, 'game');
  const original = decodeLibraryPayload('game',source.entity_id,source.payload) as GamePayload;
  const folderId = await safeFolder(db,space,original.folderId);
  for (let generation=0; ; generation++) {
    const existing = await readGameRow(db,space,copyId);
    const deleted = await db.getFirst("SELECT 1 FROM sync_tombstones WHERE owner_id=? AND entity_kind='game' AND entity_id=?",[ownerId,copyId]);
    if (!existing && !deleted) break;
    if (existing && !deleted) {
      const expected = {...rewriteGameCopy(source.payload,source.entity_id,copyId),folderId};
      const actual = await readLibraryEntity(db,space,'game',copyId);
      const moves = storedMoves(existing.moves_json);
      let equal = actual === encodeCopy(expected) && commentsOf(moves).size === notes.length;
      for (const note of notes) {
        const live = await readLibraryEntity(db,space,'annotation',annotationId(copyId,note.ply));
        if (live !== encodeLibraryPayload({...note,gameId:copyId})) equal = false;
      }
      if (equal) {
        // The second decision must wait for the complete reused copy too.
        const required = await db.getAll<{op_id:string;status:string}>(
          `SELECT op_id,status FROM sync_outbox WHERE owner_id=? AND status!='acked'
            AND ((entity_kind='game' AND entity_id=?) OR
              (entity_kind='annotation' AND entity_id>=? AND entity_id<?))`,
          [ownerId,copyId,copyId+':',copyId+';']);
        for (const op of required) {
          if (op.status==='conflict' || op.status==='blocked') fail('conflict_review_children');
          if (!publication.includes(op.op_id)) publication.push(op.op_id);
        }
        return copyId;
      }
    }
    copyId = await copyEntityId(source.entity_id,content + ':' + (generation+1),'game');
  }
  const game = {...rewriteGameCopy(source.payload, source.entity_id, copyId),folderId};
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
  if (await safeFolder(db,space,folder.parentId) !== folder.parentId) folder.parentId = null;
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

// A report or a new review must not erase the evidence linking old pins to
// their publication. Reconcile acknowledged pins, never infer a missing proof.
async function supersede(db: OpeningsSqlDatabase, record:ConflictResolutionRecord, defer: boolean) {
  const key = META.attempt + JSON.stringify([record.entityKind,record.entityId,record.id,record.restoreEpoch,record.decidedAt]);
  const receipts: {id:string;proof:string}[] = [];
  for (const {id,digest} of record.publication ?? []) {
    const op = await db.getFirst<SyncOutboxRow>('SELECT * FROM sync_outbox WHERE op_id=?',[id]);
    if (op?.status==='acked' && op.digest===digest && op.ack_proof===syncAckProof(op)) {
      receipts.push({id,proof:op.ack_proof});
    }
    // A superseded pin cannot count towards confirmation. Preserve the
    // immutable conflict version or receipt even after the pin is retired.
    if (!defer && (receipts.at(-1)?.id===id || (op?.status==='conflict' && !op.attempt_count && op.digest===digest &&
      await db.getFirst('SELECT 1 FROM sync_conflicts WHERE op_id=? AND digest=?',[id,digest])))) {
      await db.run('DELETE FROM sync_meta WHERE key=? AND value=?',[META.obligation+id,record.id]);
    }
  }
  await writeSyncMeta(db,key,JSON.stringify({record,receipts}));
  return key;
}

function distinctActive(headers: Header[], existing: ConflictResolutionRecord|null) {
  const previous = new Set(existing?.status==='confirmed'?existing.examinedVersionIds:existing?.previouslyResolved);
  const active = headers.filter(h=>!previous.has(h.version_id));
  // Restoration can preserve the same local payload twice with different
  // operation ids. Keep both proofs but offer the content only once.
  const seen = new Set<string>();
  return active.filter(h=>{
    const key = JSON.stringify([h.digest,h.origin==='remote',h.op_kind==='delete']);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function priorPublication(db:OpeningsSqlDatabase, current:ConflictResolutionRecord|null) {
  if (current?.status==='pending_publish') return current;
  if (!current?.previousAttempt?.startsWith(META.attempt)) return undefined;
  const attempt = JSON.parse(await readSyncMeta(db,current.previousAttempt) ?? '{}').record as ConflictResolutionRecord|undefined;
  if (attempt?.entityId===current.entityId && attempt.entityKind===current.entityKind) return attempt;
}

// Only collapse the previously chosen local side when the exact pinned
// operation is followed by one unsent edit from that same installation.
// All other multi-way conflicts still require individual review.
async function activeForReview(db:OpeningsSqlDatabase, headers:Header[], existing:ConflictResolutionRecord|null, epoch:number) {
  const active=distinctActive(headers,existing);
  const prior=await priorPublication(db,existing);
  // A snapshot may echo our accepted write. Keep the historical opposing
  // version to reconstruct its copy, excluding only the proven echo.
  if (prior && prior.restoreEpoch!==epoch && prior.choice==='keep_both' && prior.publication) {
    const echo=active.filter(h=>h.origin==='remote').at(-1);
    if (echo && !prior.examinedVersionIds.includes(echo.version_id) &&
        active.some(h=>h.origin!=='remote' && h.digest===echo.digest)) {
      for (const ref of prior.publication) {
        if (ref.digest!==echo.digest) continue;
        const proof=await db.getFirst<SyncOutboxRow>("SELECT * FROM sync_outbox WHERE op_id=? AND status='acked'",[ref.id]);
        if (proof && proof.entity_id===prior.entityId && proof.digest===ref.digest && proof.ack_proof===syncAckProof(proof))
          return active.filter(h=>h!==echo);
      }
    }
  }
  if (active.length!==3 || active.filter(h=>h.origin==='remote').length!==1) return active;
  if (!prior || prior.restoreEpoch===epoch || prior.choice!=='keep_both' || !prior.publication) return active;
  const locals=active.filter(h=>h.origin!=='remote');
  const ops=await db.getAll<Pick<SyncOutboxRow,'op_id'|'digest'|'origin_install_id'|'restore_epoch'|'attempt_count'|'status'>>(
    "SELECT op_id,digest,origin_install_id,restore_epoch,attempt_count,status FROM sync_outbox WHERE entity_kind=? AND entity_id=? AND status!='acked' ORDER BY seq",
    [prior.entityKind,prior.entityId]);
  const [base,edit]=ops;
  if (ops.length!==2 || !base || !edit || !prior.publication.some(r=>r.id===base.op_id && r.digest===base.digest) ||
      !locals.some(h=>h.digest===base.digest) || !locals.some(h=>h.digest===edit.digest && h.op_id===edit.op_id) ||
      ops.some(op=>op.origin_install_id!==prior.installId || op.restore_epoch!==prior.restoreEpoch ||
        op.status!=='conflict' || op.attempt_count!==0)) return active;
  return active.filter(h=>h.origin==='remote' || h.digest===edit.digest);
}

async function restoredCopies(db:OpeningsSqlDatabase, owner:string, app:string, old:ConflictResolutionRecord,
  draft:ConflictResolutionRecord, related:ConflictResolutionRecord[]) {
  if (!old.publication?.length || old.installId!==draft.installId) fail('conflict_review_children');
  const space = await librarySpaceId(db);
  for (const ref of old.publication) {
    const op = await db.getFirst<SyncOutboxRow>('SELECT * FROM sync_outbox WHERE owner_id=? AND app_id=? AND op_id=?',[owner,app,ref.id]);
    if (!op || op.digest!==ref.digest) fail('conflict_operation_missing');
    const accepted = op.status==='acked' && op.ack_proof===syncAckProof(op);
    if (accepted) {
      draft.publishOpIds.push(op.op_id);
      await db.run('UPDATE sync_meta SET value=? WHERE key=? AND value=?',
        [draft.id,META.obligation+op.op_id,old.id]);
    }
    // Unknown delivery must be looked up, never replayed as a new operation.
    if (!accepted && (op.attempt_count || op.ack_proof || !['pending','conflict'].includes(op.status) ||
        await syncPayloadDigest(op.payload)!==ref.digest)) fail('conflict_review_children');
    if (op.entity_kind===old.entityKind && op.entity_id===old.entityId) continue;
    if (op.entity_kind!=='game' && op.entity_kind!=='annotation') fail('conflict_review_children');
    const id = op.entity_id;
    const parent = op.entity_kind==='annotation'?parseAnnotationId(id)?.gameId:id;
    // The original line's annotations are reviewed with their own opposing
    // versions below, not as children of the newly created copy.
    if (op.entity_kind==='annotation' && parent===old.entityId &&
        old.reviewedChildren?.some(child=>child.id===id)) continue;
    if (!parent || !old.copyIds.includes(parent)) fail('conflict_review_children');
    const rows = await loadVersions(db,owner,app,op.entity_kind,id);
    if (rows.some(h=>h.digest!==ref.digest)) fail('conflict_review_children');
    const live = await readLibraryEntity(db,space,op.entity_kind,id);
    if (live && await syncPayloadDigest(live)!==ref.digest) fail('conflict_review_children');
    const ids = rows.map(h=>h.version_id);
    if (ids.length) {
      const record = {...draft,entityKind:op.entity_kind,entityId:id,examinedVersionIds:ids,
        examinedFingerprint:await versionFingerprint(ids),remoteRevision:op.base_revision};
      await writeResolution(db,record);
      related.push(record);
    }
    // A second restore may also have reinstated the earlier copy's operations.
    // Retire only identical, provably unsent versions retained as evidence.
    const held = await db.getAll<SyncOutboxRow>("SELECT * FROM sync_outbox WHERE owner_id=? AND app_id=? AND entity_kind=? AND entity_id=? AND status!='acked'",[owner,app,op.entity_kind,id]);
    for (const other of held) {
      if (other.attempt_count || other.ack_proof || other.digest!==ref.digest ||
          !['pending','conflict'].includes(other.status) || await syncPayloadDigest(other.payload)!==ref.digest) fail('conflict_review_children');
      if (other.op_id!==ref.id && !rows.some(h=>h.op_id===other.op_id)) fail('conflict_review_children');
      await db.run('DELETE FROM sync_meta WHERE key=?',[META.obligation+other.op_id]);
      await db.run('DELETE FROM sync_outbox WHERE op_id=?',[other.op_id]);
    }
    await db.run("DELETE FROM sync_meta WHERE key=? AND value=?",[META.obligation+ref.id,old.id]);
    if (live && !accepted) {
      await recordCurrent(db,draft.publishOpIds,owner,op.entity_kind,id,false,live,
        op.entity_kind==='annotation'?parent:(decodeLibraryPayload('game',id,live) as GamePayload).folderId);
    }
  }
}

async function requiresParentReview(db: OpeningsSqlDatabase, owner: string, app: string, id: string) {
  const parent = parseAnnotationId(id)?.gameId;
  if (!parent || !await entityConflictOpen(db, owner, app, 'game', parent)) return false;
  const versions = await loadVersions(db, owner, app, 'game', parent);
  return distinctActive(versions, await readResolution(db, 'game', parent)).some(v => v.op_kind === 'delete');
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
    const priorKey = existing?.previousAttempt;
    const old = await priorPublication(tx,existing);
    const restored = old && (old.restoreEpoch!==restoreEpoch || old.installId!==installId);
    const resolutionId = `res-${fingerprint.slice(0,24)}-${restoreEpoch}`;
    const sameEpoch = existing?.restoreEpoch===restoreEpoch && existing.installId===installId;
    if (sameEpoch && existing.choice===input.choice && existing.examinedFingerprint===fingerprint) {
      return {...existing,replayed:true};
    }
    if (existing && (sameEpoch || existing.status==='confirmed') && existing.status!=='deferred' &&
        existing.examinedFingerprint===fingerprint) fail('conflict_already_resolved');
    if (input.reviewToken!==undefined && input.reviewToken!==await childReviewToken(tx,scope.ownerId,scope.appId,input.entityKind,input.entityId)) {
      fail('conflict_resolution_stale');
    }
    const previousAttempt = old && (existing?.status==='pending_publish' || input.choice!=='defer')
      ? await supersede(tx, old, input.choice==='defer') : priorKey;
    if (input.choice === 'defer') {
      const record: ConflictResolutionRecord = {
        id: resolutionId, entityKind: input.entityKind, entityId: input.entityId, choice: 'defer', status: 'deferred',
        previousAttempt,
        previouslyResolved: existing?.status === 'confirmed' ? existing.examinedVersionIds : existing?.previouslyResolved,
        examinedVersionIds: ids, examinedFingerprint: fingerprint, remoteRevision: input.remoteRevision,
        restoreEpoch, installId, copyIds: [], publishOpIds: [], decidedAt: Date.now(),
      };
      await writeResolution(tx, record);
      if (input.session) assertOwnerSessionActive(input.session);
      return { ...record, replayed: false };
    }

    if (input.entityKind === 'annotation' && await requiresParentReview(tx, scope.ownerId, scope.appId, input.entityId)) {
      fail('conflict_review_parent');
    }
    // Never silently narrow a many-way decision to the last two rows.
    const active = await activeForReview(tx,headers,existing,restoreEpoch);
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
    let copiedComments: string[] | undefined;
    if (restored && old && old.copyIds.length) {
      if (input.choice!=='keep_both' || input.entityKind!=='game') fail('conflict_review_children');
      await restoredCopies(tx,scope.ownerId,scope.appId,old,{
        id:resolutionId,entityKind:input.entityKind,entityId:input.entityId,choice:input.choice,status:'pending_publish',
        examinedVersionIds:ids,examinedFingerprint:fingerprint,remoteRevision:input.remoteRevision,
        restoreEpoch,installId,copyIds,publishOpIds,decidedAt:Date.now(),
      },related);
    }
    if (localDeleted && !tombstonedIdentity && input.choice==='keep_remote' && input.entityKind!=='annotation') {
      // Explicit rejection of an unsent local deletion, not a resurrection
      // of a remotely tombstoned identity.
      await tx.run('DELETE FROM sync_tombstones WHERE owner_id=? AND app_id=? AND entity_kind=? AND entity_id=?',
        [scope.ownerId,scope.appId,input.entityKind,input.entityId]);
    }
    if (input.entityKind === 'folder' && (tombstonedIdentity || chosen.op_kind === 'delete')) {
      await detachChildren(tx, await librarySpaceId(tx),scope.ownerId,scope.appId,input.entityId,publishOpIds);
    }
    if (input.entityKind === 'game') {
      const gameId = input.entityId;
      const space = await librarySpaceId(tx);
      const keep = input.choice === 'keep_both'
        ? [local, remote].find(v => v && v.op_kind !== 'delete') : chosen;
      if (!keep) fail('conflict_missing');
      const removed = remoteDeleted && !localDeleted
        ? await recoverableComments(tx, scope.ownerId, scope.appId, gameId) : [];
      const selected = input.recoverCommentPlies;
      if (removed.length && (!input.reviewToken || !Array.isArray(selected))) fail('conflict_review_children');
      const recover = removed.filter(note => selected?.includes(note.ply));
      if (recover.length !== (selected?.length ?? 0) || (recover.length && keep.op_kind === 'delete')) {
        fail('conflict_review_children');
      }
      const snapshot = async (v: SyncConflictVersion) => {
        const game = decodeLibraryPayload('game', gameId, v.payload) as GamePayload;
        const notes = await collectNotesForVersion(tx, scope.ownerId, scope.appId, gameId,
          v.origin === 'remote' ? 'remote' : 'local', game, tombstonedIdentity ? v.digest : undefined, localDeleted ? local! : undefined);
        for (const note of recover) {
          if (notes.some(n => n.ply === note.ply) || await payloadTarget(game, note.ply) !== note.target) {
            fail('conflict_review_children');
          }
          notes.push(note);
        }
        notes.sort((a, b) => a.ply - b.ply);
        return { game, notes };
      };
      const deleting = keep.op_kind==='delete' || tombstonedIdentity || (localDeleted && input.choice==='keep_both');
      // Resolve edited children first. Their previous operations must no
      // longer hold the deletion that this same decision is about to write.
      const resolveChild = async (id:string, revision:number|null) => {
        const childIds = await currentVersionIds(tx,scope.ownerId,scope.appId,'annotation',id);
        await retireHeldOps(tx,scope.ownerId,scope.appId,'annotation',id);
        await alignBase(tx,scope.ownerId,scope.appId,'annotation',id,revision);
        const record: ConflictResolutionRecord = {
          id:resolutionId, entityKind:'annotation', entityId:id, choice:input.choice, status:'pending_publish',
          examinedVersionIds:childIds, examinedFingerprint:await versionFingerprint(childIds),
          remoteRevision:revision, restoreEpoch, installId, copyIds, publishOpIds, decidedAt:Date.now(),
        };
        related.push(record);
        await writeResolution(tx,record);
      };
      const prepareDeletion = async () => {
        for (const group of await openChildren(tx,scope.ownerId,scope.appId,gameId)) {
          const child = group.find(h=>h.origin==='remote');
          if (!child) fail('conflict_review_children');
          for (const h of group) await checkedVersion(tx,h);
          await resolveChild(child.entity_id,child.revision);
          if (!await readLibraryEntity(tx,space,'annotation',child.entity_id)) {
            await recordCurrent(tx,publishOpIds,input.ownerId,'annotation',child.entity_id,true,encodeDeletePayload(child.entity_id),gameId);
          }
        }
        await deleteGameTree(tx,publishOpIds,adapter,input.ownerId,gameId);
      };
      if (keep.op_kind === 'delete') {
        await prepareDeletion();
      } else {
        const { game, notes } = await snapshot(keep);
        if (deleting) {
          await prepareDeletion();
          copyIds.push(await createGameCopy(tx, publishOpIds, scope.ownerId, keep, notes));
        } else {
          if (input.choice === 'keep_both' && remote && remote !== keep && !remoteDeleted) {
            const other = await snapshot(remote);
            copyIds.push(await createGameCopy(tx, publishOpIds, scope.ownerId, remote, other.notes));
          }
          // Clear incompatible projections before writeGame enforces the shared prefix.
          const before = await readGameRow(tx, space, gameId);
          const old = before ? storedMoves(before.moves_json) : [];
          const changed = new Set<number>(localDeleted ? notes.map(n=>n.ply) : []);
          if (before) for (const ply of commentsOf(old).keys()) {
            const n = await annotationOf(gameId, before.initial_fen, old, ply);
            if (n && await payloadTarget(game, ply) !== n.target) {
              await writeComment(tx, space, gameId, ply, null);
              changed.add(ply);
            }
          }
          // A competing line and its target-bound comments form one decision.
          for (const group of await openChildren(tx,scope.ownerId,scope.appId,gameId)) {
            const child = group.find(v=>v.origin==='remote');
            if (!child || !remote || remoteDeleted) fail('conflict_review_children');
            const id = child.entity_id;
            const ply = parseAnnotationId(id)!.ply;
            for (const h of group) {
              if (h.op_kind === 'delete') { await checkedVersion(tx,h); continue; }
              const side = h.origin==='remote' ? remote : local;
              if (!side || side.op_kind==='delete') fail('conflict_review_children');
              const n = decodeLibraryPayload('annotation',id,(await checkedVersion(tx,h)).payload) as AnnotationPayload;
              const line = decodeLibraryPayload('game',gameId,side.payload) as GamePayload;
              if (await payloadTarget(line,ply) !== n.target) fail('conflict_review_children');
            }
            await resolveChild(id,child.revision);
            changed.add(ply);
          }
          await writeGameWithNotes(tx, space, {...game,folderId:await safeFolder(tx,space,game.folderId)}, notes);
          for (const ply of changed) {
            const id = annotationId(gameId, ply);
            const live = await readLibraryEntity(tx, space, 'annotation', id);
            const remoteChild = related.find(r => r.entityId === id);
            // A fresh remote-only annotation may not have a state row yet.
            const operation = await recordCurrent(tx, publishOpIds, input.ownerId, 'annotation', id, !live, live ?? encodeDeletePayload(id), gameId);
            if (remoteChild) {
              await alignBase(tx, scope.ownerId, scope.appId, 'annotation', id, remoteChild.remoteRevision);
              await tx.run("UPDATE sync_outbox SET base_revision=? WHERE op_id=? AND attempt_count=0 AND status='pending'",
                [remoteChild.remoteRevision, operation]);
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
        // A sibling decision may already have copied this exact remote
        // comment. Reconstruct that same complete snapshot, never an arbitrary
        // local/remote hybrid. Only reuse a still equivalent, live copy.
        const siblings = await annotationsOfGame(tx,scope.ownerId,scope.appId,parsed.gameId);
        copiedComments = [];
        for (const sibling of siblings) {
          if (sibling.origin!=='remote' || sibling.op_kind==='delete') continue;
          const siblingId = sibling.entity_id;
          const recorded = await readResolution(tx,'annotation',siblingId);
          if (recorded?.choice==='keep_both' && recorded.copiedComments?.includes(gameRemote.version_id) &&
              recorded.copiedComments.includes(sibling.version_id) &&
              !await entityConflictOpen(tx,scope.ownerId,scope.appId,'annotation',siblingId)) {
            const note = decodeLibraryPayload('annotation',siblingId,(await checkedVersion(tx,sibling)).payload) as AnnotationPayload;
            if (note.target!==await payloadTarget(targetGame,note.ply)) fail('conflict_review_children');
            const index = remoteNotes.findIndex(n=>n.ply===note.ply);
            if (index>=0) remoteNotes[index]=note;
            else remoteNotes.push(note);
          }
          const ply = parseAnnotationId(siblingId)?.ply;
          const included = remoteNotes.find(n=>n.ply===ply);
          if (included && await syncPayloadDigest(encodeLibraryPayload(included))===sibling.digest) copiedComments.push(sibling.version_id);
        }
        remoteNotes.sort((a,b)=>a.ply-b.ply);
        await applyVersion(adapter, tx, gameLocal);
        copyIds.push(await createGameCopy(tx, publishOpIds, scope.ownerId, fakeGame, remoteNotes));
      } else if (input.entityKind === 'folder') {
        const keep = liveLocal ?? liveRemote;
        const other = liveRemote && liveLocal && liveRemote.digest !== liveLocal.digest ? liveRemote : null;
        if (!keep) fail('conflict_missing');
        if ((tombstonedIdentity || localDeleted) && keep) {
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

    if (restored) {
      for (const h of headers) if (h.op_id) {
        await tx.run(`DELETE FROM sync_meta WHERE key=? AND EXISTS (SELECT 1 FROM sync_outbox WHERE op_id=?
           AND status='conflict' AND attempt_count=0 AND digest=?)`,[META.obligation+h.op_id,h.op_id,h.digest]);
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

    if (input.entityKind==='game') {
      // Compatible notes can predate the decision and need no rewrite.
      const required = await tx.getAll<{op_id:string;status:string}>(`SELECT op_id,status FROM sync_outbox
        WHERE owner_id=? AND app_id=? AND entity_kind='annotation' AND entity_id>=? AND entity_id<?
        AND status!='acked'`,[scope.ownerId,scope.appId,input.entityId+':',input.entityId+';']);
      for (const op of required) {
        if (op.status==='blocked'||op.status==='conflict') fail('conflict_review_children');
        if (!publishOpIds.includes(op.op_id)) publishOpIds.push(op.op_id);
      }
    }
    if (resolutionFault === 'before_commit') fail('conflict_resolution_interrupted');

    const publication = [];
    for (const id of new Set(publishOpIds)) {
      const row = await tx.getFirst<{ digest: string }>('SELECT digest FROM sync_outbox WHERE op_id=?', [id]);
      if (!row) fail('conflict_operation_missing');
      publication.push({ id, digest: row.digest });
      if (!await readSyncMeta(tx,META.obligation+id)) await writeSyncMeta(tx, META.obligation + id, resolutionId);
    }
    const reviewedChildren = [];
    for (const child of related) {
      const rows = await loadVersions(tx,scope.ownerId,scope.appId,child.entityKind,child.entityId);
      reviewedChildren.push({id:child.entityId,versions:rows.map(h=>({id:h.version_id,digest:h.digest}))});
    }
    const record: ConflictResolutionRecord = { ...pendingRecord, copiedComments, reviewedChildren, copyIds, publishOpIds, publication, status: 'pending_publish' };
    await writeResolution(tx, record);
    for (const child of related) await writeResolution(tx, { ...child, publication, parentDecision:input.entityId });
    if (input.session) assertOwnerSessionActive(input.session);
    return { ...record, replayed: false };
  });
  if (!result.replayed && result.status !== 'deferred') notifyLibraryChanged(input.ownerId);
  return result;
}

function completeManifest(record: ConflictResolutionRecord) {
  if (!record.publication?.length || !record.publishOpIds?.length) return false;
  const expected = new Set(record.publishOpIds);
  return expected.size===record.publication.length && record.publication.every(ref=>expected.delete(ref.id));
}

export async function confirmPendingResolutions(db: OpeningsSqlDatabase, ownerId: string): Promise<number> {
  const scope = await assertSyncScope(db, ownerId);
  let confirmed = 0;
  let cursor = '';
  for (;;) {
    const rows = await db.getAll<{key:string;value:string}>(
      "SELECT key,value FROM sync_meta WHERE key>=? AND key<? AND key>? AND value LIKE ? ORDER BY key LIMIT 50",
      [META.resolution,'conflict_resolution;',cursor,'%"pending_publish"%']);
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
        // The root verifies and confirms the whole group atomically. A
        // child cannot release shared pins while its parent lacks evidence.
        if (!completeManifest(record) || !record.publication || record.parentDecision) return 0;
        const children: ConflictResolutionRecord[] = [];
        for (const child of record.reviewedChildren ?? []) {
          const kind = parseAnnotationId(child.id) ? 'annotation' : 'game';
          const member = await readResolution(tx,kind,child.id);
          if (!member || member.id!==record.id || !completeManifest(member) ||
              JSON.stringify(member.publication)!==JSON.stringify(record.publication)) return 0;
          children.push(member);
          const rows = await loadVersions(tx,ownerId,scope.appId,kind,child.id);
          if (rows.length!==child.versions.length || rows.some((v,i)=>v.version_id!==child.versions[i]?.id || v.digest!==child.versions[i]?.digest)) return 0;
        }
        for (const { id, digest } of record.publication) {
          const op = await tx.getFirst<{ digest: string; ack_proof: string }>(
            "SELECT digest, ack_proof FROM sync_outbox WHERE owner_id=? AND app_id=? AND op_id=? AND status='acked'",
            [ownerId, scope.appId, id]);
          if (op?.digest !== digest || op.ack_proof !== syncAckProof({ op_id: id, digest })) return 0;
        }
        for (const child of children) await writeResolution(tx,{...child,status:'confirmed'});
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
  const active = await activeForReview(db,versions,resolution,epoch);
  const needsSelection = active.length > 2 ||
    (active.length === 2 && (active[0]!.origin === 'remote') === (active[1]!.origin === 'remote'));
  let mergePossible = false;
  const local = active.find(v=>v.origin!=='remote');
  const remote = active.find(v=>v.origin==='remote');
  if (!needsSelection && base && base.revision===state?.base_revision && local && remote &&
      local.op_kind!=='delete' && remote.op_kind!=='delete') {
    mergePossible = tryMerge(kind,id,base.payload,(await checkedVersion(db,local)).payload,(await checkedVersion(db,remote)).payload,false,false).ok;
  }
  let recoveryNotice: string | undefined;
  let reviewChildren = false;
  if (kind==='game' && open && !needsSelection) {
    try {
      await openChildren(db,ownerId,scope.appId,id);
      if (local?.op_kind === 'delete' && remote && remote.op_kind !== 'delete') {
        recoveryNotice = 'Les commentaires avant suppression sont invérifiables. Vérifiez la partie sur un autre appareil ou dans une sauvegarde.';
        await localDeletionNotes(db, local);
        recoveryNotice = undefined;
      }
    }
    catch (err) {
      if (!(err instanceof Error) || !err.message.includes('conflict_review_children')) throw err;
      reviewChildren = true;
    }
  }
  const previousPublication = await priorPublication(db,resolution);
  if (open && kind === 'annotation' && await requiresParentReview(db, scope.ownerId, scope.appId, id)) {
    recoveryNotice = 'Examinez d’abord la suppression de la partie avec ses commentaires.';
  }
  if (open && previousPublication && previousPublication.restoreEpoch!==epoch) {
    if (previousPublication.parentDecision) {
      recoveryNotice = 'Réexaminez d’abord la partie dont dépend ce commentaire ou cette copie.';
    } else {
      for (const ref of previousPublication.publication ?? []) {
        const op = await db.getFirst<SyncOutboxRow>('SELECT * FROM sync_outbox WHERE op_id=?',[ref.id]);
        if (!op || op.digest!==ref.digest || (op.attempt_count && op.status!=='acked')) {
          recoveryNotice = 'Reconnectez cet appareil pour vérifier les envois précédents, puis réexaminez la partie.';
          break;
        }
        if (previousPublication.copyIds.includes(op.entity_id) &&
            await db.getFirst("SELECT 1 FROM sync_conflicts WHERE entity_id=? AND digest!=? LIMIT 1",[op.entity_id,ref.digest])) {
          recoveryNotice = 'La copie a été modifiée. Examinez ses versions avant de reprendre cette décision.';
          break;
        }
      }
    }
  }
  return {
    reviewToken: await childReviewToken(db,scope.ownerId,scope.appId,kind,id),
    recoveryNotice,
    recoverableComments: open && kind === 'game' && remote?.op_kind === 'delete' && local && local.op_kind !== 'delete'
      ? await recoverableComments(db, scope.ownerId, scope.appId, id) : [],
    restoredCopy: Boolean(previousPublication?.copyIds.length && previousPublication.restoreEpoch!==epoch),
    active: active.map(({owner_id:_o,app_id:_a,...h})=>h), mergePossible, reviewChildren,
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
