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
};

const results: ScenarioResult[] = [];

export function reportDir() {
  return process.env.ANYCHESS_STAGING_REPORT_DIR?.trim() || '/tmp/anychess-lot05d2b';
}

export function record(result: ScenarioResult) {
  const line = { ...result, campaignId: result.campaignId || campaignId() };
  results.push(line);
  mkdirSync(reportDir(), { recursive: true });
  appendFileSync(join(reportDir(), 'results.jsonl'), `${JSON.stringify(line)}\n`);
}

export function isBlocked(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'blocked' in error && (error as { blocked?: boolean }).blocked)
    || (error instanceof Error && error.message.startsWith('blocked:'));
}

export async function scenario(
  group: StagingGroup | 'guard',
  name: string,
  remote: boolean,
  run: () => Promise<void>,
): Promise<void> {
  const t0 = Date.now();
  try {
    await run();
    record({ campaignId: campaignId(), group, name, status: remote ? 'passed' : 'not_run', remote, ms: Date.now() - t0, detail: remote ? undefined : 'no remote call' });
    if (!remote) throw new Error('a local-only scenario cannot count as remote qualification');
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
