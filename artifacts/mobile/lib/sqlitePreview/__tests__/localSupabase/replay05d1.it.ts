/** Replays the 05D.1 scenarios, including the counter-audit regressions, against local Supabase. */
import { after } from 'node:test';
import { useWorldBackend } from '../lot05d1Fixture.ts';
import { ReplayBackend } from './replayBackend.ts';
import { resetSpaces } from './stack.ts';

let current: ReplayBackend | null = null;
useWorldBackend(async () => {
  await current?.close();
  current = await ReplayBackend.create();
  return current.asServer();
});
after(async () => {
  await current?.close();
  resetSpaces();
});

await import('../sqlitePreviewLot05d1LocalSync.test.ts');
await import('../sqlitePreviewLot05d1Hardening.test.ts');
