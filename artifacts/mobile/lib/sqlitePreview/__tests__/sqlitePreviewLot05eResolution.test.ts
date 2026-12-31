import { libraryReaderGame } from '../../gameLibrary/saveReaderGameToLibrary.ts';
import { serializeReaderGamePgn } from '../../analysis/exportEnrichedPgn.ts';
import { importPgnGames } from '../../gameLibrary/importPgnGames.ts';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { captureSyncStateBeforeRestore, reconcileSyncStateAfterRestore } from '../sync/restore.ts';
import assert from 'node:assert/strict';
import { URL, fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { it } from 'node:test';
import { publishOwnerSession, closeOwnerSession, resetOwnerSessionForTests } from '../ownerSessionContext.ts';
import { classifySituation, isUserConflict } from '../sync/conflictClassify.ts';
import { mergePreferenceFields, unionTrainingAttempts } from '../sync/conflictContracts.ts';
import { tryMerge } from '../sync/conflictMerge.ts';
import { CONFLICT_LABELS } from '../sync/conflictPresentation.ts';
import { confirmPendingResolutions, inspectConflict, resolveConflict, setConflictResolutionFaultForTests } from '../sync/conflictResolution.ts';
import { reviewConflict, reviewEntities, reviewOpenEntities, reviewVersions } from '../sync/conflictReview.ts';
import { encodeLibraryPayload, type FolderPayload } from '../sync/payload.ts';
import { readSyncInstallId } from '../sync/outbox.ts';
import { REMOTE_SYNC_ENABLED } from '../sync/remote/contract.ts';
import { PLAIN_PGN, RICH_PGN, USER_B, replaceLine, world, type Device } from './lot05d1Fixture.ts';

async function decide(d: Device, kind: 'folder' | 'game' | 'annotation', id: string, choice: 'keep_local' | 'keep_remote' | 'keep_both' | 'merge' | 'defer') {
  const detail = await inspectConflict(d.db, d.owner, kind, id);
  const headers = await reviewVersions(d.db, d.owner, { entity_kind: kind, entity_id: id }, undefined, 50);
  return resolveConflict(d.db, {
    ownerId: d.owner,
    entityKind: kind,
    entityId: id,
    choice,
    reviewToken: detail.reviewToken,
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
    assert.deepEqual(comments.sort(), ['Texte A', 'Texte B']);
    for (const g of await a.store.listGames()) assert.match(g.moves.at(-1)!.comment!, /Finale berlinoise/);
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
    assert.equal(detail.ancestorAvailable, true);
    await decide(b, 'folder', child.id, 'merge');
    const folder = await b.store.getFolder(child.id);
    assert.equal(folder!.name, 'Renommé');
    assert.equal(folder!.parentId, other.id);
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
        reviewToken: detail.reviewToken,
    examined: headers.map((h) => ({ versionId: h.version_id, digest: h.digest, revision: Number(h.revision) })),
        remoteRevision: detail.current?.revision ?? null,
        restoreEpoch: detail.restoreEpoch,
        installId: (await readSyncInstallId(b.db))!,
      }),
      /stale/,
    );
    const after = await inspectConflict(b.db, b.owner, 'game', game.id);
    assert.equal(after.versions.length, 3);
    const view = await reviewConflict(b.db, b.owner, { entity_kind: 'game', entity_id: game.id });
    assert.deepEqual(view.presentation.choices.map(c => c.id), ['defer']);
    await assert.rejects(decide(b, 'game', game.id, 'keep_both'), /multiple_versions/);
    await decide(b, 'game', game.id, 'defer');
    assert.equal((await b.client.inspect('game', game.id)).open, true);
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

for (const phase of ['before', 'after']) {
  it('05E kills a real resolution ' + phase + ' SQLite commit and replays once', async () => {
    await world(async ({ device }) => {
      const { a, b } = await pair(device);
      const { id } = await a.import(RICH_PGN);
      await a.sync();
      await b.sync();
      await a.store.renameGame(id, 'A');
      await b.store.renameGame(id, 'B');
      await a.sync();
      await b.sync();
      const view = await b.client.inspect('game', id);
      const input = {
        ownerId: b.owner, entityKind: 'game', entityId: id, choice: 'keep_both',
        examined: view.versions.map(v => ({ versionId: v.version_id, digest: v.digest, revision: v.revision })),
        remoteRevision: view.current.revision, installId: await readSyncInstallId(b.db), restoreEpoch: view.restoreEpoch,
      };
      await b.db.close();
      const child = spawnSync(process.execPath, ['--experimental-strip-types', '--import', './scripts/register-tsx-loader.mjs',
        fileURLToPath(new URL('./lot05eCrash.ts', import.meta.url)), b.path, phase, JSON.stringify(input)], { encoding: 'utf8', timeout: 30000 });
      assert.equal(child.signal, 'SIGKILL', child.stderr);
      await b.open();
      await b.restart();
      assert.equal((await b.store.listGames()).length, phase === 'before' ? 1 : 2);
      assert.equal((await b.client.inspect('game', id)).open, phase === 'before');
      const decision = await decide(b, 'game', id, 'keep_both');
      assert.equal(decision.replayed, phase === 'after');
      await b.restart();
      await b.restart();
      assert.equal((await decide(b, 'game', id, 'keep_both')).replayed, true);
      await b.sync();
      await a.sync();
      for (const d of [a, b]) {
        const games = await d.store.listGames();
        assert.equal(games.length, 2);
        for (const g of games) assert.equal(g.moves.filter(m => m.comment).length, 2);
      }
    });
  });
}

it('05E preserves both annotated moves when a renamed game is deleted remotely', async () => {
  await world(async ({ device }) => {
    const { a, b } = await pair(device);
    const { id } = await a.import(RICH_PGN);
    await a.sync();
    await b.sync();
    await a.store.deleteGame(id);
    await b.store.renameGame(id, 'Gardée');
    await a.sync();
    await b.sync();
    await b.restart();
    const r = await decide(b, 'game', id, 'keep_both');
    await b.sync();
    await a.sync();
    const c = await device();
    await c.sync();
    for (const d of [a, b, c]) {
      assert.equal(await d.store.getGame(id), null);
      const copy = (await d.store.getGame(r.copyIds[0]!))!;
      assert.match(copy.moves[0]!.comment!, /Le centre/);
      assert.match(copy.moves.at(-1)!.comment!, /Finale berlinoise/);
      assert.match(copy.source.rawPgn!, /Finale berlinoise/);
    }
  });
});

it('05E waits for child proofs across quota refusal, lost response and restart', async () => {
  await world(async ({ device, server }) => {
    const { a, b } = await pair(device);
    const { id } = await a.import(RICH_PGN);
    await a.sync();
    await b.sync();
    await a.store.updateGameMoveComment(id, 1, 'AA');
    await b.store.updateGameMoveComment(id, 1, 'BB');
    await a.sync();
    await b.sync();
    const key = id + ':1';
    const r = await decide(b, 'annotation', key, 'keep_both');
    const raw = b.transport;
    const limit = server.quotaBytes;
    const copy = r.copyIds[0]!;
    let block = true;
    let lost = false;
    b.use({ ...raw, push: async q => {
      const hasChild = q.ops.some(o => o.entityId.startsWith(copy + ':'));
      if (hasChild && block) server.quotaBytes = 1;
      const result = await raw.push(q);
      if (hasChild && !block && !lost) {
        lost = true;
        throw new Error('response lost');
      }
      return result;
    } });
    await b.sync();
    await b.restart();
    await a.sync();
    assert.equal((await b.client.inspect('annotation', key)).resolution?.status, 'pending_publish');
    assert.ok((await b.pending()).some(o => o.entity_id.startsWith(copy + ':') && o.status === 'retry'));
    block = false;
    server.quotaBytes = limit;
    await b.sync().catch(() => undefined);
    assert.ok(lost);
    await b.restart();
    await b.restart();
    await b.sync();
    await a.sync();
    assert.equal((await b.client.inspect('annotation', key)).resolution?.status, 'confirmed');
    assert.equal((await a.store.listGames()).length, 2);
    assert.equal((await a.store.getGame(copy))!.moves[0]!.comment, 'AA');
    assert.equal((await b.pending()).length, 0);
  });
});

for (const first of ['A', 'B']) for (const choice of ['keep_both', 'keep_remote', 'keep_local'] as const) {
  it('05E settles competing Nc3/Nf3 ' + first + ' first ' + choice, async () => {
    await world(async ({ device }) => {
      const { a, b } = await pair(device);
      const { id } = await a.import(PLAIN_PGN);
      await a.sync();
      await b.sync();
      await replaceLine(a, id, '1. d4 d5 2. c4 e6 3. Nc3 *');
      await replaceLine(b, id, '1. d4 d5 2. c4 e6 3. Nf3 {This is Nf3} *');
      const [x, y] = first === 'A' ? [a, b] : [b, a];
      for (let i = 0; i < 2; i++) { await x.sync(); await y.sync(); }
      await decide(y, 'game', id, choice);
      for (let i = 0; i < 8; i++) { await y.sync(); await x.sync(); }
      const c = await device();
      await c.sync();
      await x.restart();
      await x.sync();
      const expected = choice === 'keep_both' ? ['Nc3', 'Nf3'] : [(first === 'A') === (choice === 'keep_remote') ? 'Nc3' : 'Nf3'];
      for (const d of [a, b, c]) {
        const games = await d.store.listGames();
        assert.deepEqual(games.map(g => g.moves[4]!.san).sort(), expected);
        for (const g of games) assert.equal(g.moves[4]!.comment, g.moves[4]!.san === 'Nf3' ? 'This is Nf3' : undefined);
        assert.deepEqual(await d.entities(), await c.entities());
        assert.equal((await d.pending()).length, 0);
        assert.equal((await d.client.dependencies()).length, 0);
        assert.equal((await reviewOpenEntities(d.db, d.owner)).length, 0);
      }
    });
  });
}

it('05E scans past 50 closed groups and 500 previous decisions', async () => {
  await world(async ({ device }) => {
    const { a, b } = await pair(device);
    const games = [];
    for (let i = 0; i < 51; i++) games.push(await a.import(PLAIN_PGN.replace('Rapide', 'Rapide' + i).replace('A"', 'A' + i + '"')));
    await a.sync();
    await b.sync();
    for (const g of games) {
      await a.store.renameGame(g.id, 'A' + g.id);
      await b.store.renameGame(g.id, 'B' + g.id);
    }
    await a.sync();
    await b.sync();
    const first = await reviewEntities(b.db, b.owner, undefined, 50);
    const [last] = await reviewEntities(b.db, b.owner, first.at(-1));
    for (const g of first) await decide(b, 'game', g.entity_id, 'keep_remote');
    await b.sync();
    await b.restart();
    assert.deepEqual(await reviewOpenEntities(b.db, b.owner, undefined, 1), [last]);
    for (let i = 0; i < 501; i++) await b.db.run('INSERT INTO sync_meta(key,value) VALUES (?,?)',
      ['conflict_resolution:folder\nf' + i, JSON.stringify({ status: 'confirmed' })]);
    await decide(b, 'game', last!.entity_id, 'keep_local');
    assert.equal(await confirmPendingResolutions(b.db, b.owner), 0);
    await b.sync();
    assert.equal((await b.client.inspect('game', last!.entity_id)).resolution?.status, 'confirmed');
  });
});

it('05E shares a single remote copy across independent concurrent decisions', async () => {
  await world(async ({ device }) => {
    const { a, b } = await pair(device);
    const c = await device();
    const { id } = await a.import(RICH_PGN);
    for (const d of [a, b, c]) await d.sync();
    await a.store.renameGame(id, 'AA');
    await b.store.renameGame(id, 'BB');
    await c.store.renameGame(id, 'CC');
    for (const d of [a, b, c]) await d.sync();
    const rb = await decide(b, 'game', id, 'keep_both');
    const rc = await decide(c, 'game', id, 'keep_both');
    assert.deepEqual(rb.copyIds, rc.copyIds);
    for (let i = 0; i < 3; i++) for (const d of [b, a, c]) await d.sync();
    for (const d of [a, b, c]) assert.equal((await d.store.listGames()).filter(g => g.displayName === 'AA (copie)').length, 1);
    assert.equal((await c.client.inspect('game', id)).open, true);
  });
});

it('05E rejects an expired session before applying a checked choice', async () => {
  await world(async ({ device }) => {
    const { a, b } = await pair(device);
    const { id } = await a.import(PLAIN_PGN);
    await a.sync();
    await b.sync();
    await a.store.renameGame(id, 'A');
    await b.store.renameGame(id, 'B');
    await a.sync();
    await b.sync();
    const view = await b.client.inspect('game', id);
    const session = publishOwnerSession({ owner: b.owner, spaceId: b.space, generation: '1', epoch: 1 });
    try {
      const decision = resolveConflict(b.db, {
        ownerId: b.owner, session, entityKind: 'game', entityId: id, choice: 'keep_both',
        examined: view.versions.map(v => ({ versionId: v.version_id, digest: v.digest, revision: v.revision })),
        remoteRevision: view.current.revision, installId: (await readSyncInstallId(b.db))!, restoreEpoch: view.restoreEpoch,
      });
      closeOwnerSession();
      await assert.rejects(decision, /stale_session/);
      assert.equal((await b.store.listGames()).length, 1);
      assert.equal((await b.client.inspect('game', id)).open, true);
    } finally { resetOwnerSessionForTests(); }
  });
});

it('05E restoration cannot confirm an earlier pending decision or replay its copies', async () => {
  await world(async ({ device, dir }) => {
    const { a, b } = await pair(device);
    const { id } = await a.import(RICH_PGN);
    await a.sync();
    await b.sync();
    const path = join(dir, 'before-conflict.db');
    await b.db.close();
    await copyFile(b.path, path);
    await b.open();
    await a.store.renameGame(id, 'A');
    await b.store.renameGame(id, 'B');
    await a.sync();
    await b.sync();
    const r = await decide(b, 'game', id, 'keep_both');
    const saved = await captureSyncStateBeforeRestore(b.db);
    await b.db.close();
    await copyFile(path, b.path);
    b.db = NodeOpeningsSqlDatabase.open(b.path);
    await reconcileSyncStateAfterRestore(b.db, saved);
    await b.restart();
    await b.restart();
    assert.equal(await confirmPendingResolutions(b.db, b.owner), 0);
    const view = await b.client.inspect('game', id);
    assert.notEqual(view.restoreEpoch, r.restoreEpoch);
    assert.ok(view.open);
    await assert.rejects(resolveConflict(b.db, { ownerId:b.owner, entityKind:'game', entityId:id, choice:'keep_both', installId:r.installId, restoreEpoch:r.restoreEpoch, examined:[], remoteRevision:r.remoteRevision }), /epoch_mismatch/);
    assert.notEqual(view.resolution?.status, 'confirmed');
    for (const v of r.examinedVersionIds) assert.ok(view.versions.some(x => x.version_id === v));
    const report = await b.sync();
    assert.equal(report.pushed, 0);
    assert.equal(await a.store.getGame(r.copyIds[0]!), null);
    await decide(b, "game", id, "keep_both");
    await settleReviewed([b,a,await device()]);
    assert.ok(await a.store.getGame(r.copyIds[0]!));
  });
});

it('05E rejects an obsolete folder ancestor without changing the folder', async () => {
  await world(async ({ device }) => {
    const { a, b } = await pair(device);
    const other = await a.store.createFolder('Other');
    const folder = await a.store.createFolder('Initial');
    await a.sync();
    await b.sync();
    await a.store.renameFolder(folder.id, 'Renamed');
    await b.store.moveFolder(folder.id, other.id);
    await a.sync();
    await b.sync();
    const before = await b.store.getFolder(folder.id);
    await b.db.run('UPDATE sync_meta SET value=? WHERE key=?',
      [JSON.stringify({ revision: 999, payload: 'obsolete' }), 'conflict_base:folder\n' + folder.id]);
    await assert.rejects(decide(b, 'folder', folder.id, 'merge'), /ancestor_missing/);
    assert.deepEqual(await b.store.getFolder(folder.id), before);
    assert.equal((await b.client.inspect('folder', folder.id)).open, true);
  });
});

async function settleReviewed(devices: Device[]) {
  for (const d of devices) { await d.restart(); await d.restart(); }
  for (let i = 0; i < 8; i++) for (const d of devices) await d.sync();
  const expected = await devices[0]!.entities();
  for (const d of devices) {
    assert.deepEqual(await d.entities(), expected);
    assert.deepEqual(await d.pending(), []);
    assert.deepEqual(await d.client.dependencies(), []);
    assert.deepEqual(await reviewOpenEntities(d.db, d.owner), []);
    assert.equal((await d.db.getFirst<{n:number}>("SELECT count(*) n FROM sync_meta WHERE key LIKE 'resolution_op:%'"))!.n, 0);
  }
}

for (const name of ['Changed','Fresh']) it('05E N1 deletion survives another rename ' + name, async () => {
  await world(async ({device}) => {
    const {a,b} = await pair(device), c = await device();
    const {id} = await a.import(RICH_PGN);
    for (const d of [a,b,c]) await d.sync();
    await a.store.updateGameMoveComment(id,1,'');
    await b.store.renameGame(id,'Changed');
    for (const d of [a,b,a,b,c]) await d.sync();
    await b.store.renameGame(id,'Temp');
    for (const d of [b,a,c]) await d.sync();
    await a.store.deleteGame(id);
    await b.store.renameGame(id,name);
    await a.sync(); await b.sync();
    await decide(b,'game',id,'keep_both');
    await settleReviewed([b,a,c]);
    for (const d of [a,b,c]) {
      const games = await d.store.listGames();
      assert.equal(games.length,1);
      const exported=serializeReaderGamePgn(libraryReaderGame(games[0]!));
      assert.doesNotMatch(exported,/Le centre/);
      assert.match(exported,/Finale berlinoise/);
      assert.equal(importPgnGames(exported).imported.length,1);
      assert.deepEqual(games[0]!.moves.flatMap((m,i)=>m.comment?[i+1]:[]),[16]);
    }
  });
});

for (const first of ['A','B']) for (const choice of ['keep_both','keep_local','keep_remote'] as const) {
  it('05E N2 paired lines ' + first + choice, async () => {
    await world(async ({device}) => {
      const {a,b} = await pair(device), c = await device();
      const {id} = await a.import(PLAIN_PGN);
      for (const d of [a,b,c]) await d.sync();
      await replaceLine(a,id,'1. d4 d5 2. c4 e6 3. Nc3 {A3} *');
      await replaceLine(b,id,'1. d4 d5 2. c4 e6 3. Nf3 {B3} *');
      const [x,y] = first==='A' ? [a,b] : [b,a];
      await x.sync(); await y.sync();
      const r = await decide(y,'game',id,choice);
      await settleReviewed([y,x,c]);
      const expected = choice==='keep_both'?['Nc3:A3','Nf3:B3']:[(first==='A')===(choice==='keep_remote')?'Nc3:A3':'Nf3:B3'];
      for (const d of [a,b,c]) {
        const games = await d.store.listGames();
        assert.deepEqual(games.map(g=>g.moves[4]!.san+':'+g.moves[4]!.comment).sort(),expected);
        assert.deepEqual(games.map(g=>g.id).sort(),[id,...r.copyIds].sort());
      }
      assert.equal((await y.client.inspect('game',id)).resolution?.status,'confirmed');
    });
  });
}

for (const first of [true,false]) it('05E N4 folder first ' + first, async () => {
  await world(async ({device}) => {
    const {a,b} = await pair(device), c = await device();
    const f = await a.store.createFolder('F');
    const {id} = await a.import(RICH_PGN,f.id);
    for (const d of [a,b,c]) await d.sync();
    await a.store.deleteFolder(f.id);
    await b.store.renameGame(id,'keep');
    await a.sync(); await b.sync();
    if (first) await decide(b,'folder',f.id,'keep_both');
    const r = await decide(b,'game',id,'keep_both');
    if (!first) await decide(b,'folder',f.id,'keep_remote');
    await settleReviewed([b,a,c]);
    for (const d of [a,b,c]) {
      const copy = await d.store.getGame(r.copyIds[0]!);
      assert.ok(copy);
      assert.notEqual(copy.folderId,f.id);
      assert.equal(copy.moves.filter(m=>m.comment).length,2);
    }
  });
});

for (const mode of ['same','renamed','deleted']) it('05E N5 repeated double ' + mode, async () => {
  await world(async ({device}) => {
    const {a,b} = await pair(device), c = await device();
    const {id} = await a.import(RICH_PGN);
    for (const d of [a,b,c]) await d.sync();
    async function both(name:string) {
      await a.store.renameGame(id,'Remote'); await b.store.renameGame(id,name);
      await a.sync(); await b.sync();
      const r = await decide(b,'game',id,'keep_both');
      await settleReviewed([b,a,c]);
      return r.copyIds[0]!;
    }
    const old = await both('Local');
    if (mode==='renamed') await b.store.renameGame(old,'MY SAVED COPY');
    if (mode==='deleted') await b.store.deleteGame(old);
    for (const d of [b,a,c]) await d.sync();
    const next = await both('Other');
    assert.equal(old===next,mode==='same');
    if (mode==='renamed') assert.equal((await a.store.getGame(old))!.displayName,'MY SAVED COPY');
  });
});

it('05E N6 no implicit third comment', async () => {
  await world(async ({device})=>{
    const {a,b} = await pair(device), c = await device();
    const {id} = await a.import(RICH_PGN);
    for (const d of [a,b,c]) await d.sync();
    await a.store.renameGame(id,'A'); await b.store.renameGame(id,'B');
    await a.store.updateGameMoveComment(id,1,'A-text'); await b.store.updateGameMoveComment(id,1,'B-text');
    for (const d of [a,b,c]) await d.sync();
    await c.store.updateGameMoveComment(id,1,'C-text'); await c.sync(); await b.sync();
    await assert.rejects(decide(b,'game',id,'keep_both'),/review_children/);
    assert.equal((await b.store.listGames()).length,1);
    assert.equal((await b.client.inspect('annotation',id+':1')).versions.length,3);
  });
});

for (const first of [1,16]) it('05E N11 reuses the complete remote pair '+first,async()=>{
  await world(async ({device})=>{
    const {a,b}=await pair(device),c=await device();
    const {id}=await a.import(RICH_PGN);
    for (const d of [a,b,c]) await d.sync();
    for (const d of [a,b]) {
      await d.store.updateGameMoveComment(id,1,d===a?'α':'β');
      await d.store.updateGameMoveComment(id,16,d===a?'γ':'δ');
    }
    await a.sync();await b.sync();
    for (const ply of [first,17-first]) await decide(b,'annotation',id+':'+ply,'keep_both');
    await settleReviewed([b,a,c]);
    const games=await a.store.listGames();
    assert.deepEqual(games.map(g=>g.moves.map(m=>m.comment).join('')).sort(),['αγ','βδ']);
  });
});

it('05E N8/N9 same-revision tampering and incompatible edits are not mergeable',async()=>{
  await world(async ({device})=>{
    const {a,b}=await pair(device);
    const f=await a.store.createFolder('Original');
    await a.sync(); await b.sync();
    await a.store.renameFolder(f.id,'Alice'); await b.store.renameFolder(f.id,'Bob');
    await a.sync(); await b.sync();
    const view=await reviewConflict(b.db,b.owner,{entity_kind:'folder',entity_id:f.id});
    assert.ok(view.ancestorAvailable);
    assert.ok(!view.presentation.choices.some(c=>c.id==='merge'));
    await b.db.run("UPDATE sync_meta SET value=json_set(value,'$.payload',json_set(json_extract(value,'$.payload'),'$.name','Alice')) WHERE key=?",['conflict_base:folder\n'+f.id]);
    await assert.rejects(decide(b,'folder',f.id,'merge'),/ancestor_missing/);
  });
});

it('05E N7 flags a manifest missing after upgrade',async()=>{
  await world(async ({device})=>{
    const {a,b}=await pair(device);
    const {id}=await a.import(PLAIN_PGN);
    await a.sync(); await b.sync();
    await a.store.renameGame(id,'A'); await b.store.renameGame(id,'B');
    await a.sync(); await b.sync();
    await decide(b,'game',id,'keep_both');
    await b.db.run("UPDATE sync_meta SET value=json_remove(value,'$.publication') WHERE key LIKE 'conflict_resolution:%'");
    await b.db.run("DELETE FROM sync_meta WHERE key LIKE 'resolution_op:%'");
    await b.sync(); await b.restart(); await b.sync();
    assert.equal((await b.client.inspect('game',id)).resolution?.status,'pending_publish');
    assert.ok((await b.client.status()).conditions.includes('incomplete'));
  });
});

it('05E N6 client rejects a child changed after review',async()=>{
  await world(async ({device})=>{
    const {a,b}=await pair(device);
    const {id}=await a.import(RICH_PGN);
    await a.sync(); await b.sync();
    await a.store.renameGame(id,'A'); await b.store.renameGame(id,'B');
    await a.sync(); await b.sync();
    const v=await b.client.inspect('game',id);
    await b.store.updateGameMoveComment(id,1,'later');
    await assert.rejects(b.client.resolve({
      entityKind:'game',entityId:id,choice:'keep_both',reviewToken:v.reviewToken,
      examined:v.versions.map(h=>({versionId:h.version_id,digest:h.digest,revision:h.revision})),
      remoteRevision:v.current.revision,restoreEpoch:v.restoreEpoch,installId:(await readSyncInstallId(b.db))!,
    }),/stale/);
    assert.equal((await b.store.listGames()).length,1);
  });
});

for (const stage of ['pending','withCopy','newEdit']) it('05E N3 restores twice then publishes once '+stage,async()=>{
  await world(async ({device,dir})=>{
    const {a,b}=await pair(device), c=await device();
    const {id}=await a.import(RICH_PGN);
    for(const d of [a,b,c]) await d.sync();
    const path=join(dir,'saved.sqlite');
    async function save(){await b.db.close();await copyFile(b.path,path);await b.open();}
    if(stage!=='withCopy') await save();
    await a.store.renameGame(id,'A'); await b.store.renameGame(id,'B'); await a.sync(); await b.sync();
    const r=await decide(b,'game',id,'keep_both');
    if(stage==='withCopy') await save();
    for(let i=0;i<2;i++){
      if(i===1 && stage==='newEdit') await b.store.renameGame(id,'New local');
      const saved=await captureSyncStateBeforeRestore(b.db);
      await b.db.close();await copyFile(path,b.path);b.db=NodeOpeningsSqlDatabase.open(b.path);
      await reconcileSyncStateAfterRestore(b.db,saved);await b.restart();await b.restart();
      assert.equal(await confirmPendingResolutions(b.db,b.owner),0);
      await decide(b,'game',id,'defer');
      const next=await decide(b,'game',id,'keep_both');
      assert.deepEqual(next.copyIds,r.copyIds);
      assert.notEqual(next.id,r.id);
    }
    await settleReviewed([b,a,c]);
    assert.equal((await a.store.listGames()).length,2);
    assert.equal((await a.store.getGame(id))!.displayName,stage==='newEdit'?'New local':'B');
    assert.equal((await b.client.inspect('game',id)).resolution?.status,'confirmed');
  });
});

it('05E N4 nested folder and game survive parent first',async()=>{
  await world(async ({device})=>{
    const {a,b}=await pair(device),c=await device();
    const f=await a.store.createFolder('Root');
    const sub=await a.store.createFolder('Sub',f.id);
    const {id}=await a.import(RICH_PGN,sub.id);
    for(const d of [a,b,c]) await d.sync();
    await a.store.deleteFolder(f.id,{deleteContents:true});
    await b.store.renameGame(id,'Keep');await b.store.renameFolder(sub.id,'Child');
    await a.sync();await b.sync();
    for (const folder of [f,sub]) {
      if ((await b.client.inspect('folder',folder.id)).open) await decide(b,'folder',folder.id,'keep_both');
    }
    const r=await decide(b,'game',id,'keep_both');
    await settleReviewed([b,a,c]);
    assert.equal((await c.store.getGame(r.copyIds[0]!))!.moves.filter(m=>m.comment).length,2);
  });
});

it('05E N9 a deleted comment cannot offer a two-text copy',async()=>{
  await world(async ({device})=>{
    const {a,b}=await pair(device);
    const {id}=await a.import(RICH_PGN);
    await a.sync();await b.sync();
    await a.store.updateGameMoveComment(id,1,'');
    await b.store.updateGameMoveComment(id,1,'B');
    await a.sync();await b.sync();
    const view=await reviewConflict(b.db,b.owner,{entity_kind:'annotation',entity_id:id+':1'});
    assert.deepEqual(view.presentation.choices.map(c=>c.id),['keep_local','keep_remote','defer']);
  });
});
