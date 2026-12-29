/** Staging qualification environment. Ordinary suites never import this module. */
import { REMOTE_SYNC_ENABLED } from '../../sync/remote/contract.ts';
import {
  FORBIDDEN_SYNC_PROJECT_REFS,
  STAGING_SYNC_ORIGIN,
  STAGING_SYNC_PROJECT_REF,
} from '../../sync/remote/supabaseTransport.ts';

export const STAGING_GROUPS = [
  'environment', 'auth', 'transport', 'first-sync', 'differential', 'convergence',
  'isolation', 'concurrency', 'incidents', 'conflicts', 'storage', 'restore', 'perf', 'cleanup',
] as const;
export type StagingGroup = (typeof STAGING_GROUPS)[number];

export type StagingAccount = { label: 'A' | 'B'; email: string; password: string };

const text = (name: string) => process.env[name]?.trim() ?? '';

export function requestedGroup(): StagingGroup | 'all' {
  const raw = (process.env.ANYCHESS_REMOTE_STAGING_GROUP ?? 'all').trim();
  if (raw === 'all' || (STAGING_GROUPS as readonly string[]).includes(raw)) return raw as StagingGroup | 'all';
  throw new Error(`unknown remote group ${raw}`);
}

export function groupEnabled(group: StagingGroup): boolean {
  const requested = requestedGroup();
  return requested === 'all' || requested === group;
}

export function missingRemoteEnv(): string[] {
  const missing: string[] = [];
  if (process.env.ANYCHESS_REMOTE_SYNC_STAGING !== '1') missing.push('ANYCHESS_REMOTE_SYNC_STAGING');
  if (text('ANYCHESS_STAGING_PROJECT_REF') !== STAGING_SYNC_PROJECT_REF) missing.push('ANYCHESS_STAGING_PROJECT_REF');
  if (text('ANYCHESS_STAGING_SUPABASE_URL') !== STAGING_SYNC_ORIGIN) missing.push('ANYCHESS_STAGING_SUPABASE_URL');
  if (!text('ANYCHESS_STAGING_ANON_KEY')) missing.push('ANYCHESS_STAGING_ANON_KEY');
  return missing;
}

export function missingAccounts(which: Array<'A' | 'B'> = ['A', 'B']): string[] {
  const missing: string[] = [];
  for (const label of which) {
    if (!text(`ANYCHESS_STAGING_USER_${label}_EMAIL`)) missing.push(`ANYCHESS_STAGING_USER_${label}_EMAIL`);
    if (!text(`ANYCHESS_STAGING_USER_${label}_PASSWORD`)) missing.push(`ANYCHESS_STAGING_USER_${label}_PASSWORD`);
  }
  return missing;
}

export function stagingConfig() {
  const missing = missingRemoteEnv();
  if (missing.length) throw Object.assign(new Error(`blocked: ${missing.join(',')}`), { blocked: true });
  const url = text('ANYCHESS_STAGING_SUPABASE_URL');
  const ref = text('ANYCHESS_STAGING_PROJECT_REF');
  const key = text('ANYCHESS_STAGING_ANON_KEY');
  if (REMOTE_SYNC_ENABLED) throw new Error('product remote sync must stay disabled');
  if ((FORBIDDEN_SYNC_PROJECT_REFS as readonly string[]).includes(ref)) throw new Error('forbidden project');
  if (url !== STAGING_SYNC_ORIGIN || !url.includes(STAGING_SYNC_PROJECT_REF)) throw new Error('unexpected staging URL');
  if (key.includes('service_role') || key.startsWith('sb_secret_')) throw new Error('privileged key refused');
  return { url, ref, key, origin: STAGING_SYNC_ORIGIN };
}

export function stagingAccount(label: 'A' | 'B'): StagingAccount {
  const missing = missingAccounts([label]);
  if (missing.length) throw Object.assign(new Error(`blocked: ${missing.join(',')}`), { blocked: true });
  return {
    label,
    email: text(`ANYCHESS_STAGING_USER_${label}_EMAIL`),
    password: text(`ANYCHESS_STAGING_USER_${label}_PASSWORD`),
  };
}

export function bindStagingPublicEnv() {
  const { url, key } = stagingConfig();
  process.env.EXPO_PUBLIC_SUPABASE_URL = url;
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = key;
  process.env.ANYCHESS_REMOTE_SYNC_STAGING = '1';
}

export function perfLevel(): 1 | 2 | 3 {
  const n = Number(process.env.ANYCHESS_REMOTE_PERF_LEVEL ?? '1');
  return n === 2 || n === 3 ? n : 1;
}
