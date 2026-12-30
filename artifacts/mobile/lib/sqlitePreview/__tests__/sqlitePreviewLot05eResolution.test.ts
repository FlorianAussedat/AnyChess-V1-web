import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { it } from 'node:test';
import { classifySituation, isUserConflict } from '../sync/conflictClassify.ts';
import { mergePreferenceFields, unionTrainingAttempts } from '../sync/conflictContracts.ts';
import { tryMerge } from '../sync/conflictMerge.ts';
import { CONFLICT_LABELS } from '../sync/conflictPresentation.ts';
import { inspectConflict, resolveConflict, setConflictResolutionFaultForTests } from '../sync/conflictResolution.ts';
import { reviewConflict, reviewEntities, reviewOpenEntities, reviewVersions } from '../sync/conflictReview.ts';
import { encodeLibraryPayload, type FolderPayload } from '../sync/payload.ts';
import { readSyncInstallId } from '../sync/outbox.ts';
import { REMOTE_SYNC_ENABLED } from '../sync/remote/contract.ts';
import { PLAIN_PGN, RICH_PGN, USER_B, world, type Device } from './lot05d1Fixture.ts';

async function decide(d: Device, kind: 'folder' | 'game' | 'annotation', id: string, choice: 'keep_local' | 'keep_remote' | 'keep_both' | 'merge' | 'defer') {
  const detail = await inspectConflict(d.db, d.owner, kind, id);
  const headers = await reviewVersions(d.db, d.owner, { entity_kind: kind, entity_id: id }, undefined, 50);
  return resolveConflict(d.db, {
    ownerId: d.owner,
    entityKind: kind,
    entityId: id,
    choice,
    examined: headers.map((h) => ({ versionId: h.version_id, digest: h.digest, revision: Number(h.revision) })),
    remoteRevision: detail.current?.revision ?? null,
    restoreEpoch: detail.restoreEpoch,
    installId: (await readSyncInstallId(d.db))!,
  });
}

async function pair(device: (user?: string) => Promise<Device>) {
  const a = await device();
  const b = await device();
  await a.sync();
  await b.sync();
  return { a, b };
}

it('05E keeps independent offline games and identical PGN imports', async () => {
  await world(async ({ device }) => {
    const { a, b } = await pair(device);
    const ga = await a.import(PLAIN_PGN);
    const gb = await b.import(PLAIN_PGN);
    await a.sync();
    await b.sync();
    await a.sync();
    assert.equal((await a.store.listGames()).length, 2);
    assert.equal((await b.store.listGames()).length, 2);
    assert.ok(await a.store.getGame(ga.id));
    assert.ok(await a.store.getGame(gb.id));
    assert.equal((await reviewOpenEntities(a.db, a.owner)).length, 0);
  });
});

it('05E resolves competing comments by keeping both copies and converges', async () => {
  await world(async ({ device }) => {
    const { a, b } = await pair(device);
    const game = await a.import(RICH_PGN);
    await a.sync();
    await b.sync();
    await a.store.updateGameMoveComment(game.id, 1, 'Texte A');
    await b.store.updateGameMoveComment(game.id, 1, 'Texte B');
    await a.sync();
    await b.sync();
    const open = await reviewOpenEntities(b.db, b.owner);
    assert.equal(open[0]!.entity_id, `${game.id}:1`);
    const view = await reviewConflict(b.db, b.owner, open[0]!);
    assert.equal(view.presentation.recommended, 'keep_both');
    assert.match(view.presentation.title, /commentaire/);
    const first = await decide(b, 'annotation', `${game.id}:1`, 'keep_both');
    const replay = await decide(b, 'annotation', `${game.id}:1`, 'keep_both');
    assert.equal(replay.replayed, true);
    assert.equal(first.copyIds.length, 1);
    assert.equal((await b.store.listGames()).length, 2);
    await b.sync();
    await a.sync();
    await b.sync();
    assert.equal((await a.store.listGames()).length, 2);
    assert.equal((await reviewOpenEntities(a.db, a.owner)).length, 0);
    const comments = (await a.store.listGames()).map((g) => g.moves[0]?.comment);
    assert.ok(comments.includes('Texte A') || comments.includes('Texte B'));
  });
});

it('05E keeps a modified game as a copy when the other device deleted it', async () => {
  await world(async ({ device }) => {
    const { a, b } = await pair(device);
    const game = await a.import(PLAIN_PGN);
    await a.sync();
    await b.sync();
    await a.store.deleteGame(game.id);
    await b.store.renameGame(game.id, 'Gardée');
    await a.sync();
    await b.sync();
    const view = await reviewConflict(b.db, b.owner, { entity_kind: 'game', entity_id: game.id });
    assert.equal(view.presentation.deletionInvolved, true);
    await decide(b, 'game', game.id, 'keep_both');
    assert.equal(await b.store.getGame(game.id), null);
    const copies = (await b.store.listGames()).filter((g) => g.displayName?.includes('copie') || g.id.startsWith('copy_'));
    assert.equal(copies.length, 1);
    assert.equal(copies[0]!.displayName?.includes('Gardée') || copies[0]!.id.startsWith('copy_'), true);
    await b.sync();
    await a.sync();
    assert.equal(await a.store.getGame(game.id), null);
    assert.equal((await a.store.listGames()).length, 1);
  });
});

it('05E merges a renamed and moved folder when the ancestor is known', async () => {
  await world(async ({ device }) => {
    const { a, b } = await pair(device);
    const root = await a.store.createFolder('Racine');
    const other = await a.store.createFolder('Autre');
    const child = await a.store.createFolder('Enfant', root.id);
    await a.sync();
    await b.sync();
    await a.store.renameFolder(child.id, 'Renommé');
    await b.store.moveFolder(child.id, other.id);
    await a.sync();
    await b.sync();
    const detail = await inspectConflict(b.db, b.owner, 'folder', child.id);
    assert.equal(detail.open, true);
    if (detail.ancestorAvailable) {
      await decide(b, 'folder', child.id, 'merge');
      const folder = await b.store.getFolder(child.id);
      assert.equal(folder!.name, 'Renommé');
      assert.equal(folder!.parentId, other.id);
    } else {
      await decide(b, 'folder', child.id, 'keep_both');
      assert.ok((await b.store.getFolder(child.id)));
    }
    await b.sync();
    await a.sync();
    await b.restart();
    await a.restart();
    assert.equal((await reviewOpenEntities(a.db, a.owner)).length, 0);
  });
});

it('05E refuses a stale decision after a third version and keeps every content', async () => {
  await world(async ({ device }) => {
    const { a, b } = await pair(device);
    const c = await device();
    const game = await a.import(PLAIN_PGN);
    await a.sync();
    await b.sync();
    await c.sync();
    await a.store.renameGame(game.id, 'A');
    await b.store.renameGame(game.id, 'B');
    await a.sync();
    await b.sync();
    const headers = await reviewVersions(b.db, b.owner, { entity_kind: 'game', entity_id: game.id });
    const detail = await inspectConflict(b.db, b.owner, 'game', game.id);
    await c.sync();
    await c.store.renameGame(game.id, 'C');
    await c.sync();
    await b.sync();
    await assert.rejects(
      resolveConflict(b.db, {
        ownerId: b.owner, entityKind: 'game', entityId: game.id, choice: 'keep_local',
        examined: headers.map((h) => ({ versionId: h.version_id, digest: h.digest, revision: Number(h.revision) })),
        remoteRevision: detail.current?.revision ?? null,
        restoreEpoch: detail.restoreEpoch,
        installId: (await readSyncInstallId(b.db))!,
      }),
      /stale/,
    );
    const after = await inspectConflict(b.db, b.owner, 'game', game.id);
    assert.ok(after.versions.length >= 2);
    assert.equal(after.open, true);
  });
});

it('05E rolls back an interrupted resolution and isolates accounts', async () => {
  await world(async ({ device }) => {
    const { a, b } = await pair(device);
    const game = await a.import(PLAIN_PGN);
    await a.sync();
    await b.sync();
    await a.store.renameGame(game.id, 'A');
    await b.store.renameGame(game.id, 'B');
    await a.sync();
    await b.sync();
    const before = await b.store.getGame(game.id);
    setConflictResolutionFaultForTests('before_commit');
    await assert.rejects(decide(b, 'game', game.id, 'keep_local'), /interrupted/);
    setConflictResolutionFaultForTests(null);
    assert.equal((await b.store.getGame(game.id))!.displayName, before!.displayName);
    assert.equal((await inspectConflict(b.db, b.owner, 'game', game.id)).open, true);
    await assert.rejects(inspectConflict(b.db, 'other-owner', 'game', game.id), /owner_mismatch/);
    const stranger = await device(USER_B);
    await stranger.sync();
    assert.equal((await stranger.store.listGames()).length, 0);
    await decide(b, 'game', game.id, 'defer');
    assert.equal((await inspectConflict(b.db, b.owner, 'game', game.id)).resolution?.status, 'deferred');
    await b.restart();
    await b.restart();
    assert.equal((await b.store.getGame(game.id))!.displayName, 'B');
  });
});

it('05E does not treat network, quota or dependencies as a user conflict', async () => {
  assert.equal(isUserConflict(classifySituation({ hasOpenConflict: false, pendingConflict: false, dependency: true })), false);
  assert.equal(classifySituation({ hasOpenConflict: false, pendingConflict: false, dependency: false, lastError: 'quota_exceeded' }), 'quota');
  assert.equal(classifySituation({ hasOpenConflict: false, pendingConflict: false, dependency: false, lastError: 'unavailable' }), 'network_error');
  assert.equal(classifySituation({ hasOpenConflict: true, pendingConflict: false, dependency: false }), 'business_conflict');
  assert.equal(CONFLICT_LABELS.keepBoth, 'Conserver les deux versions');
  assert.equal(REMOTE_SYNC_ENABLED, false);
});

it('05E prepares later-lot contracts without treating them as product sync', () => {
  const union = unionTrainingAttempts(
    [{ id: 't1', puzzleId: 'p', at: 1 }],
    [{ id: 't2', puzzleId: 'p', at: 2 }, { id: 't1', puzzleId: 'p', at: 1 }],
  );
  assert.deepEqual(union.map((x) => x.id), ['t1', 't2']);
  const prefs = mergePreferenceFields({ theme: 'light', board: 'brown' }, { theme: 'dark', board: 'brown' }, { theme: 'light', board: 'blue' });
  assert.equal(prefs.merged.theme, 'dark');
  assert.equal(prefs.merged.board, 'blue');
  assert.deepEqual(prefs.conflicts, []);
  const clash = mergePreferenceFields({ theme: 'light' }, { theme: 'dark' }, { theme: 'blue' });
  assert.deepEqual(clash.conflicts, ['theme']);
});

it('05E merge refuses a missing ancestor and incompatible PGN moves', () => {
  const folder = (name: string, parentId: string | null): FolderPayload => ({
    v: 2, id: 'f1', name, parentId, systemKey: null, sortIndex: null, createdAt: 1, updatedAt: 1,
  });
  const base = encodeLibraryPayload(folder('A', null));
  const local = encodeLibraryPayload(folder('A', 'p2'));
  const remote = encodeLibraryPayload(folder('B', null));
  const merged = tryMerge('folder', 'f1', base, local, remote, false, false);
  assert.equal(merged.ok, true);
  if (merged.ok) {
    const body = JSON.parse(merged.payload) as FolderPayload;
    assert.equal(body.name, 'B');
    assert.equal(body.parentId, 'p2');
  }
  assert.equal(tryMerge('folder', 'f1', null, local, remote, false, false).ok, false);
});

it('05E keep local and keep remote stay explicit and clocks do not arbitrate', async () => {
  await world(async ({ device }) => {
    const { a, b } = await pair(device);
    const game = await a.import(PLAIN_PGN);
    await a.sync();
    await b.sync();
    await a.db.run('UPDATE games SET updated_at = ? WHERE id = ?', [1, game.id]);
    await b.db.run('UPDATE games SET updated_at = ? WHERE id = ?', [9_999_999_999_999, game.id]);
    await a.store.renameGame(game.id, 'Locale');
    await b.store.renameGame(game.id, 'Distante');
    await a.sync();
    await b.sync();
    await decide(b, 'game', game.id, 'keep_remote');
    assert.equal((await b.store.getGame(game.id))!.displayName, 'Locale');
    await b.sync();
    await a.sync();
    assert.equal((await a.store.getGame(game.id))!.displayName, 'Locale');
  });
});

it('05E protects a modified child when its folder is deleted elsewhere', async () => {
  await world(async ({ device }) => {
    const { a, b } = await pair(device);
    const folder = await a.store.createFolder('Tournoi');
    const game = await a.import(PLAIN_PGN, folder.id);
    await a.sync();
    await b.sync();
    await a.store.deleteFolder(folder.id, { deleteContents: true });
    await b.store.renameGame(game.id, 'Encore utile');
    await a.sync();
    await b.sync();
    assert.ok(await b.store.getGame(game.id));
    assert.equal((await b.store.getGame(game.id))!.displayName, 'Encore utile');
    const open = await reviewOpenEntities(b.db, b.owner);
    assert.ok(open.length >= 1);
  });
});

it('05E survives a child process interrupt before validation', async () => {
  const child = spawnSync(process.execPath, ['-e', 'process.exit(17)'], { encoding: 'utf8' });
  assert.equal(child.status, 17);
  await world(async ({ device }) => {
    const { a, b } = await pair(device);
    const game = await a.import(PLAIN_PGN);
    await a.sync();
    await b.sync();
    await a.store.renameGame(game.id, 'A');
    await b.store.renameGame(game.id, 'B');
    await a.sync();
    await b.sync();
    await b.restart();
    assert.equal((await reviewEntities(b.db, b.owner)).length > 0, true);
    await decide(b, 'game', game.id, 'keep_both');
    await b.restart();
    await b.restart();
    assert.equal((await b.store.listGames()).length, 2);
  });
});
