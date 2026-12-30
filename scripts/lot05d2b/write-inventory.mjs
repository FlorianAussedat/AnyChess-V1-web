#!/usr/bin/env node
/** Local slot inventory. Does not contact Supabase and never deletes. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const state = process.env.ANYCHESS_STAGING_STATE_DIR?.trim() || '/tmp/anychess-lot05d2b-state';
const out = process.argv[2];
if (!out) {
  console.error('usage: write-inventory.mjs <output.json>');
  process.exit(2);
}
const plan = { 'A-preview': [1, 2, 3], 'A-dev': [1], 'B-preview': [1, 2, 3, 4], 'B-dev': [1] };
let slots = [];
try { slots = JSON.parse(readFileSync(join(state, 'registry.json'), 'utf8')); } catch { slots = []; }
const missing = {};
for (const [space, numbers] of Object.entries(plan)) {
  missing[space] = numbers.filter((slot) => !existsSync(join(state, 'dbs', `${space}-${slot}.db`)));
}
mkdirSync(join(out, '..'), { recursive: true });
writeFileSync(out, `${JSON.stringify({
  campaignId: process.env.ANYCHESS_REMOTE_CAMPAIGN_ID ?? null,
  stateDir: state,
  quota: 20,
  plan,
  slots: slots.map((slot) => ({ ...slot, present: existsSync(slot.path) })),
  missingDatabases: missing,
}, null, 2)}\n`);
