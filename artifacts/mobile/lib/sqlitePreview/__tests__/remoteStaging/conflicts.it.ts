import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { groupEnabled } from './env.ts';
import { marker } from './registry.ts';
import { scenario } from './report.ts';
import { stagingWorld } from './world.ts';

describe('05D.2B remote conflicts', { skip: !groupEnabled('conflicts') }, () => {
  it('keeps both original versions of a concurrent folder rename', async () => {
    await scenario('conflicts', 'rename-rename', true, async () => stagingWorld(async (w) => {
      const session = await w.session('A');
      const a1 = await w.install(session, { slot: 1 });
      const a2 = await w.install(session, { slot: 2 });
      await a1.sync({ initialPublication: 'grant' });
      await a2.sync({ initialPublication: 'grant' });
      const folder = await a1.store.createFolder(marker('Base-conflit'));
      await a1.sync({});
      await a2.sync({});
      await a1.store.renameFolder(folder.id, marker('Depuis-A1'));
      await a2.store.renameFolder(folder.id, marker('Depuis-A2'));
      await a1.sync({});
      await a2.sync({});
      await a1.sync({});
      const conflicts = [...await a1.conflicts(), ...await a2.conflicts()];
      assert.ok(conflicts.length >= 1);
      const payloads = conflicts.map((c) => c.payload);
      assert.ok(payloads.some((p) => p.includes(marker('Depuis-A1'))) || (await a1.store.getFolder(folder.id))!.name === marker('Depuis-A1'));
      assert.ok(payloads.some((p) => p.includes(marker('Depuis-A2'))) || (await a2.store.getFolder(folder.id))!.name === marker('Depuis-A2'));
    }));
  });
});
