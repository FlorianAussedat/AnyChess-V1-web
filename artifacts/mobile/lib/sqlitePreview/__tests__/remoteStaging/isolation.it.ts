import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PLAIN_PGN } from '../lot05d1Fixture.ts';
import { readSyncMeta } from '../../sync/migrate.ts';
import { SYNC_META_APP_ID } from '../../sync/schema.ts';
import { groupEnabled } from './env.ts';
import { marker } from './registry.ts';
import { scenario } from './report.ts';
import { stagingWorld, withApp } from './world.ts';

describe('05D.2B functional isolation', { skip: !groupEnabled('isolation') }, () => {
  it('keeps accounts A and B and Preview/Dev spaces apart', async () => {
    await scenario('isolation', 'accounts-and-variants', true, async () => stagingWorld(async (w) => {
      const a = await w.session('A');
      const b = await w.session('B');
      const a1 = await w.install(a, { slot: 1 });
      const a2 = await w.install(a, { slot: 3 });
      const b1 = await w.install(b, { slot: 1 });
      const aDev = await w.install(a, { app: 'dev', slot: 1 });
      const bDev = await w.install(b, { app: 'dev', slot: 1 });
      assert.equal(await readSyncMeta(a1.db, SYNC_META_APP_ID), 'preview');
      assert.equal(await readSyncMeta(aDev.db, SYNC_META_APP_ID), 'dev');
      assert.equal(await readSyncMeta(bDev.db, SYNC_META_APP_ID), 'dev');

      const folderA = await withApp('preview', () => a1.store.createFolder(marker('Chez-A')));
      const folderB = await withApp('preview', () => b1.store.createFolder(marker('Chez-B')));
      const folderDev = await withApp('dev', () => aDev.store.createFolder(marker('Chez-A-Dev')));
      const folderBDev = await withApp('dev', () => bDev.store.createFolder(marker('Chez-B-Dev')));
      await withApp('preview', () => a1.import(PLAIN_PGN.replace('Rapide', marker('A'))));
      await withApp('preview', () => b1.import(PLAIN_PGN.replace('Rapide', marker('B'))));
      await withApp('dev', () => aDev.import(PLAIN_PGN.replace('Rapide', marker('A-Dev'))));
      await a1.sync({ initialPublication: 'grant' });
      await a2.sync({ initialPublication: 'grant' });
      await b1.sync({ initialPublication: 'grant' });
      await aDev.sync({ initialPublication: 'grant' });
      await bDev.sync({ initialPublication: 'grant' });
      await a2.sync({});
      await aDev.restart();
      aDev.connect();
      await aDev.sync({});

      assert.ok(await a2.store.getFolder(folderA.id));
      assert.equal(await b1.store.getFolder(folderA.id), null);
      assert.equal(await a2.store.getFolder(folderB.id), null);
      assert.equal(await aDev.store.getFolder(folderA.id), null);
      assert.equal(await a1.store.getFolder(folderDev.id), null);
      assert.ok(await aDev.store.getFolder(folderDev.id));
      assert.ok(await b1.store.getFolder(folderB.id));
      assert.ok(await bDev.store.getFolder(folderBDev.id));
      assert.equal(await b1.store.getFolder(folderBDev.id), null);
      assert.equal(await bDev.store.getFolder(folderB.id), null);
      assert.equal(await readSyncMeta(aDev.db, SYNC_META_APP_ID), 'dev');

      await a1.session.signOut();
      await assert.rejects(a1.sync({}));
      assert.ok(await a1.store.getFolder(folderA.id));
    }));
  });
});
