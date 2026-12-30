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
const results = lines.map((line) => JSON.parse(line));
const count = (status) => results.filter((r) => r.status === status).length;
const remotePassed = results.filter((r) => r.status === 'passed' && r.remote === true).length;
const requested = process.env.ANYCHESS_REMOTE_REQUIRED_GROUPS?.trim() || process.env.ANYCHESS_REMOTE_STAGING_GROUP?.trim() || 'all';
const required = requested === 'all' ? ALL : [requested];
const missing = required.filter((group) => !results.some((r) => r.group === group && r.status === 'passed' && r.remote === true));
const falsePass = results.filter((r) => r.status === 'passed' && r.remote !== true);
const summary = {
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
if (!results.length || summary.failed || summary.blocked || remotePassed === 0 || missing.length || falsePass.length) process.exit(3);
