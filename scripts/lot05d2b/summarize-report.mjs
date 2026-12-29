#!/usr/bin/env node
/** Aggregate JSONL scenario results. Never upgrades a blocked or local-only line to passed. */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.env.ANYCHESS_STAGING_REPORT_DIR?.trim() || '/tmp/anychess-lot05d2b';
mkdirSync(dir, { recursive: true });
const lines = (() => {
  try { return readFileSync(join(dir, 'results.jsonl'), 'utf8').trim().split('\n').filter(Boolean); }
  catch { return []; }
})();
const results = lines.map((line) => JSON.parse(line));
const count = (status) => results.filter((r) => r.status === status).length;
const remotePassed = results.filter((r) => r.status === 'passed' && r.remote === true).length;
const summary = {
  generatedAt: new Date().toISOString(),
  client: 'node',
  remotePassed,
  passed: count('passed'),
  failed: count('failed'),
  blocked: count('blocked'),
  not_run: count('not_run'),
  results,
};
writeFileSync(join(dir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
if (!results.length) {
  console.error('lot05d2b: no scenario results');
  process.exit(3);
}
if (summary.failed || summary.blocked || remotePassed === 0) process.exit(3);
