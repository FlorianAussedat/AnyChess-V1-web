/** Structured remote qualification report. A local-only check is never a remote success. */
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { StagingGroup } from './env.ts';
import { campaignId } from './registry.ts';

export type ScenarioStatus = 'passed' | 'failed' | 'not_run' | 'blocked';

export type ScenarioResult = {
  campaignId?: string;
  group: StagingGroup | 'guard';
  name: string;
  status: ScenarioStatus;
  remote: boolean;
  ms: number;
  detail?: string;
  exchanges?: number;
  terminal?: boolean;
};

const results: ScenarioResult[] = [];

export function reportDir() {
  return process.env.ANYCHESS_STAGING_REPORT_DIR?.trim() || '/tmp/anychess-lot05d2b';
}

export function scrub(text: string) {
  return text
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted-jwt]')
    .replace(/sb_(?:publishable|secret)_[A-Za-z0-9_-]+/g, '[redacted-key]')
    .replace(/(password|refresh_token|access_token|anon_key)=([^&\s]+)/gi, '$1=[redacted]');
}

export function record(result: ScenarioResult) {
  const line = {
    ...result,
    campaignId: result.campaignId || campaignId(),
    detail: result.detail ? scrub(result.detail) : result.detail,
  };
  results.push(line);
  mkdirSync(reportDir(), { recursive: true });
  appendFileSync(join(reportDir(), 'results.jsonl'), `${JSON.stringify(line)}\n`);
}

export function isBlocked(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'blocked' in error && (error as { blocked?: boolean }).blocked)
    || (error instanceof Error && error.message.startsWith('blocked:'));
}

// Scenarios run sequentially in a dedicated test process.
let exchanges = 0;
export function observedResponse() { exchanges += 1; }

export async function scenario(
  group: StagingGroup | 'guard',
  name: string,
  remote: boolean,
  run: () => Promise<void>,
): Promise<void> {
  exchanges = 0;
  const t0 = Date.now();
  try {
    await run();
    if (!remote) {
      record({ campaignId: campaignId(), group, name, status: 'not_run', remote: false, ms: Date.now() - t0, detail: 'no remote call' });
      return;
    }
    if (!exchanges) throw new Error('missing remote response');
    record({ terminal: true, exchanges, campaignId: campaignId(), group, name, status: 'passed', remote: true, ms: Date.now() - t0 });
  } catch (error) {
    const blocked = isBlocked(error);
    record({
      campaignId: campaignId(), group, name, status: blocked ? 'blocked' : 'failed', remote, ms: Date.now() - t0,
      detail: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

export function recorded() {
  return results.slice();
}
