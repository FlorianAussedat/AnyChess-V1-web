import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNodeStorageLabHarness } from '../harnessNode.ts';
import { isCommittedPartialCopy, readOperationSnapshot } from '../forcedClose.ts';
import { assertLabReference } from '../referenceDigests.ts';
import { recipeOrigin } from '../report.ts';
import { PerfProbe, withPerfProbe } from '../perfProbe.ts';
import { syntheticLibrary } from '../syntheticLibrary.ts';
import {
  fingerprintsForGame,
  projectionFingerprints,
} from '../../gameLibrary/sqlite/fingerprints.ts';

process.env.EXPO_PUBLIC_APP_CLIENT = 'storagelab';

test('vc12 source and published chain match after grouped copy with and without PerfProbe', async () => {
  for (const probe of [null, new PerfProbe()]) {
    const h = await createNodeStorageLabHarness(100);
    try {
      await withPerfProbe(probe, () => h.run());
      const snapshot = await readOperationSnapshot(h.db);
      assert.equal(snapshot.state, 'published');
      assertLabReference(100, snapshot.digests.source!, snapshot.digests.target!);
      assert.throws(() => assertLabReference(100, snapshot.digests.source!, 'x'));
      assert.throws(() => assertLabReference(100, 'x', snapshot.digests.target!));
      assert.deepEqual(snapshot.digests, {
        source: '2946ca984f0ca2bd9abfc143c0f6d52b5b43e1c0c5bb1cf2f1abd29690fc3813',
        target: 'd1acb6cbca1c0f55c14b99617947f1adbc323711799fea6902ba889b37f7f18b',
      });
      if (probe) {
        const { buckets } = probe.finish();
        for (const category of ['sqlite_insert', 'sqlite_select']) {
          const b = buckets.find((b) => b.category === category);
          assert.ok(b && b.calls > 0 && b.calls < 40 && b.inclusiveMs >= b.exclusiveMs);
        }
      }
    } finally {
      await h.close();
    }
  }
});

test('only a committed partial copy allows a hold and the same proof survives reopen', async () => {
  const h = await createNodeStorageLabHarness(202);
  try {
    let partial;
    await assert.rejects(
      h.run(async (stage, cursor) => {
        if (stage !== 'after_commit') return;
        partial = await readOperationSnapshot(h.db);
        assert.equal(cursor, 100);
        assert.equal(partial.games, 97);
        assert.ok(isCommittedPartialCopy(partial, cursor));
        assert.ok(!isCommittedPartialCopy(partial, cursor + 1));
        assert.ok(!isCommittedPartialCopy({ ...partial, state: 'validating' }, cursor));
        assert.ok(!isCommittedPartialCopy({ ...partial, games: 98 }, cursor));
        throw Error('stop');
      }),
    );
    await h.db.close();
    await h.open();
    assert.deepEqual(await readOperationSnapshot(h.db), partial);
    await h.run();
    const done = await readOperationSnapshot(h.db);
    assert.equal(done.games, 202);
    assert.equal(done.state, 'published');
    assert.ok(!isCommittedPartialCopy(done, done.cursor!));
  } finally {
    await h.close();
  }
});

test('post-reopen validation rejects a single altered projection without count changes', async () => {
  for (const field of [
    'game_annotations SET payload_json',
    'game_sources SET raw_pgn',
    'games SET display_name',
  ]) {
    const h = await createNodeStorageLabHarness(100);
    try {
      let mutated = false;
      await assert.rejects(
        h.run(async (stage) => {
          if (stage !== 'validating') return;
          const table = field.split(' ')[0];
          await h.db.run(
            'UPDATE ' + field + "='changed' WHERE rowid=(SELECT min(rowid) FROM " + table + ')',
          );
          mutated = true;
        }),
      );
      assert.ok(mutated);
      assert.notEqual((await readOperationSnapshot(h.db)).state, 'published');
    } finally {
      await h.close();
    }
  }
});

test('a reused record with changed moves never reuses stale fingerprints', async () => {
  const project = projectionFingerprints();
  const game = syntheticLibrary(1).games[0];
  const before = await project(game);
  game.moves[0].san = 'd4!';
  const after = await project(game);
  const { identity, ...full } = await fingerprintsForGame(game);
  assert.ok(identity);
  assert.notEqual(before.moves, after.moves);
  assert.deepEqual(after, full);
});

test('historical provenance is never inferred from volume or current APK', () => {
  const current = 'a'.repeat(40);
  assert.match(recipeOrigin({}, current), /vc\?.*inconnu.*historique/);
  assert.match(
    recipeOrigin({ gitSha: 'c61de60c46a4e6a104e002489874ff2bb1bc883f' }, current),
    /vc11.*historique/,
  );
  assert.match(recipeOrigin({ gitSha: current, versionCode: 13 }, current), /vc13.*même commit/);
});
