import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadVoskModelWhenIdle, startVoskWhenIdle } from '../voskEngineReady.ts';

describe('loadVoskModelWhenIdle', () => {
  it('waits out a busy first load and then keeps the model ready', async () => {
    let busy = true;
    let loads = 0;
    const native = {
      isModelBusy: () => busy,
      isModelReady: () => loads > 0 && !busy,
      load: async () => {
        loads += 1;
        busy = false;
      },
    };
    setTimeout(() => {
      busy = false;
    }, 20);
    await loadVoskModelWhenIdle(native, '/vosk/fr/model', { attempts: 8, delayMs: 10 });
    assert.equal(loads, 1);
  });

  it('retries a busy rejection and still surfaces a later real load error', async () => {
    let calls = 0;
    const native = {
      isModelBusy: () => false,
      isModelReady: () => false,
      load: async () => {
        calls += 1;
        if (calls === 1) throw new Error('E_BUSY busy');
        throw new Error('load');
      },
    };
    await assert.rejects(
      () => loadVoskModelWhenIdle(native, '/vosk/en/model', { attempts: 4, delayMs: 1 }),
      /load/,
    );
    assert.equal(calls, 2);
  });

  it('does not hide a persistent busy failure', async () => {
    const native = {
      isModelBusy: () => true,
      load: async () => {
        throw new Error('load should not run while busy');
      },
    };
    await assert.rejects(
      () => loadVoskModelWhenIdle(native, '/vosk/fr/model', { attempts: 3, delayMs: 1 }),
      /busy/,
    );
  });

  it('retries a busy start and keeps a permission error', async () => {
    let calls = 0;
    const native = {
      isModelBusy: () => false,
      start: async () => {
        calls += 1;
        if (calls === 1) throw new Error('E_BUSY');
      },
    };
    await startVoskWhenIdle(native, 7, { attempts: 3, delayMs: 1 });
    assert.equal(calls, 2);

    const denied = {
      start: async () => {
        throw new Error('permission');
      },
    };
    await assert.rejects(() => startVoskWhenIdle(denied, 8, { attempts: 3, delayMs: 1 }), /permission/);
  });
});
