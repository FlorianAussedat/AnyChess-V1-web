/** Replays the 05D.1 scenarios, including the counter-audit regressions, against local Supabase. */
import assert from 'node:assert/strict';
import { after } from 'node:test';
import { useWorldBackend } from '../lot05d1Fixture.ts';
import { ReplayBackend } from './replayBackend.ts';
import { resetSpaces } from './stack.ts';

let current: ReplayBackend | null = null;
let worlds = 0;
let calls = 0;
useWorldBackend(async () => {
  calls += current?.calls.length ?? 0;
  await current?.close();
  worlds++;
  current = await ReplayBackend.create();
  return current.asServer();
});
after(async () => {
  await current?.close();
  resetSpaces();
  calls += current?.calls.length ?? 0;
  assert.ok(worlds > 0 && calls > 0, 'no scenario reached the local stack');
});

await import('../sqlitePreviewLot05d1LocalSync.test.ts');
await import('../sqlitePreviewLot05d1Hardening.test.ts');
