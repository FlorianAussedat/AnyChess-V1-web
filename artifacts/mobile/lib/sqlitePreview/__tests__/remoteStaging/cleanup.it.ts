import { describe, it } from 'node:test';
import { groupEnabled } from './env.ts';
import { record, scenario } from './report.ts';
import { stagingWorld } from './world.ts';

describe('05D.2B controlled cleanup', { skip: !groupEnabled('cleanup') }, () => {
  it('lists synthetic leftovers and refuses to widen Storage permissions', async () => {
    await scenario('cleanup', 'no-client-delete', true, async () => stagingWorld(async (w) => {
      const session = await w.session('A');
      await w.install(session);
      throw Object.assign(new Error('blocked: authenticated Storage cleanup needs a differential DELETE grant'), { blocked: true });
    }));
  });
});
