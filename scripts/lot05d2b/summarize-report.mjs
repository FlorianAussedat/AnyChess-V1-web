#!/usr/bin/env node
/** Aggregate one campaign. A missing required group cannot produce a positive summary. */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const ALL = ['environment', 'auth', 'transport', 'first-sync', 'differential', 'convergence', 'isolation', 'concurrency', 'incidents', 'conflicts', 'storage', 'restore', 'perf', 'cleanup'];
const dir = process.env.ANYCHESS_STAGING_REPORT_DIR?.trim() || '/tmp/anychess-lot05d2b';
mkdirSync(dir, { recursive: true });
const lines = (() => {
  try { return readFileSync(join(dir, 'results.jsonl'), 'utf8').trim().split('\n').filter(Boolean); }
  catch { return []; }
})();
let invalid = false;
const results = lines.flatMap(line => {
  try {
    const item = JSON.parse(line);
    if (item?.campaignId && item.campaignId === process.env.ANYCHESS_REMOTE_CAMPAIGN_ID) return [item];
  } catch { /* interrupted record */ }
  invalid = true;
  return [];
});
const count = (status) => results.filter((r) => r.status === status).length;
const terminal = r => r.terminal === true && r.status === 'passed' && r.remote === true && r.exchanges > 0;
const remotePassed = results.filter(terminal).length;
const requested = process.env.ANYCHESS_REMOTE_REQUIRED_GROUPS?.trim() || process.env.ANYCHESS_REMOTE_STAGING_GROUP?.trim() || 'all';
const required = requested === 'all' ? ALL : [requested];
const scenarios = {
  environment: ['origin-and-anon-rpc'], auth: ['session-lifecycle'], transport: ['open-preview'],
  'first-sync': ['a1-a2-reference'], differential: ['one-folder'], convergence: ['duplicate-cases', 'three-installs'],
  isolation: ['accounts-and-variants'], concurrency: ['parallel-folders'],
  incidents: ['lost-push-response', 'sign-out-before-cycle', 'sign-out-during-network'],
  conflicts: ['rename-rename'], storage: ['simple-backup'], restore: ['previous-backup'],
  perf: ['level-' + (process.env.ANYCHESS_REMOTE_PERF_LEVEL || '1')], cleanup: ['read-only-inventory'],
};
const missing = required.filter(group => !scenarios[group]?.every(name =>
  results.filter(r => r.group === group && r.name === name && terminal(r)).length === 1));
const falsePass = results.filter(r => r.status === 'passed' && r.remote !== true);
const suiteFailed = Number(process.env.ANYCHESS_REMOTE_SUITE_STATUS || 0) !== 0;
const summary = {
  invalid, suiteFailed,
  generatedAt: new Date().toISOString(),
  campaignId: process.env.ANYCHESS_REMOTE_CAMPAIGN_ID ?? null,
  client: 'node',
  remotePassed,
  passed: count('passed'),
  failed: count('failed'),
  blocked: count('blocked'),
  not_run: count('not_run'),
  missingRequired: missing,
  falsePass: falsePass.map((r) => r.name),
  results,
};
writeFileSync(join(dir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
if (invalid || suiteFailed || !results.length || summary.failed || summary.blocked || remotePassed === 0 || missing.length || falsePass.length) process.exit(3);
