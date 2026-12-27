/** Replays the 05D.2A bis protocol scenarios against local Supabase. */
import assert from 'node:assert/strict';
import { after } from 'node:test';
import { useWorldBackend } from '../lot05d1Fixture.ts';
import { ReplayBackend } from './replayBackend.ts';
import { resetSpaces } from './stack.ts';

let current: ReplayBackend | null = null;
const used = new Set<string>();
const collect = () => { for (const c of current?.calls ?? []) used.add(c); };
useWorldBackend(async () => {
  collect();
  await current?.close();
  current = await ReplayBackend.create();
  return current.asServer();
});
after(async () => {
  collect();
  await current?.close();
  resetSpaces();
  for (const m of ['push', 'lookup', 'pull', 'snapshot', 'content']) assert.ok(used.has(m), m);
});

await import('../sqlitePreviewLot05d2aBisProtocol.test.ts');
