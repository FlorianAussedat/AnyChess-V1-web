import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PLAIN_PGN } from '../lot05d1Fixture.ts';
import { groupEnabled } from './env.ts';
import { scenario } from './report.ts';
import { converged, stagingWorld } from './world.ts';

describe('05D.2B functional isolation', { skip: !groupEnabled('isolation') }, () => {
  it('keeps accounts A and B and Preview/Dev spaces apart', async () => {
    await scenario('isolation', 'accounts-and-variants', true, async () => stagingWorld(async (w) => {
      const a = await w.session('A');
      const b = await w.session('B');
      const a1 = await w.install(a);
      const a2 = await w.install(a);
      const b1 = await w.install(b);
      const dev = await w.install(a, { app: 'dev' });
      await a1.import(PLAIN_PGN);
      await a1.store.createFolder('Chez A');
      await b1.import(PLAIN_PGN);
      await b1.store.createFolder('Chez B');
      await a1.sync({ initialPublication: 'grant' });
      await a2.sync({ initialPublication: 'grant' });
      await b1.sync({ initialPublication: 'grant' });
      await dev.sync({ initialPublication: 'grant' });
      await converged([a1, a2]);
      assert.equal((await b1.store.listFolders()).some((f) => f.name === 'Chez A'), false);
      assert.equal((await a2.store.listFolders()).some((f) => f.name === 'Chez B'), false);
      assert.equal((await dev.store.listFolders()).some((f) => f.name === 'Chez A'), false);
      await a1.session.signOut();
      await assert.rejects(a1.sync({}));
      assert.ok((await a1.store.listFolders()).some((f) => f.name === 'Chez A'));
    }));
  });
});
