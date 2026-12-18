/**
 * After a simulated restore cut, the rehearsal session port is cleared.
 * Verify must be able to reattach that port without resuming the restore.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, test } from 'node:test';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import {
  __setProductRehearsalPortForTests,
  clearProductRehearsalSession,
  getProductRehearsalPort,
  reattachProductRehearsalPort,
} from '../productRehearsalSession.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  clearProductRehearsalSession();
});

test('verify reattaches the rehearsal port without resuming a pending restore', async () => {
  const consoleSource = readFileSync(join(root, 'app/rehearsal/index.tsx'), 'utf8');
  const verify = consoleSource.slice(consoleSource.indexOf('testID="rehearsal-verify"'));
  assert.match(verify, /reattachProductRehearsalPort/);
  assert.doesNotMatch(verify.slice(0, 800), /ensureProductRehearsalSession/);

  __setProductRehearsalRuntimeForTests(false);
  await assert.rejects(() => reattachProductRehearsalPort(), /not_product_rehearsal_runtime/);

  __setProductRehearsalRuntimeForTests(true);
  const port = {
    owner: 'guest' as const,
    kv: { getItem: async () => null, setItem: async () => {} },
    db: { usable: true },
    reopen: async () => ({ usable: true }),
  };
  __setProductRehearsalPortForTests(port as never);
  assert.equal(await reattachProductRehearsalPort(), port);
  clearProductRehearsalSession();
  assert.equal(getProductRehearsalPort(), null);
});
