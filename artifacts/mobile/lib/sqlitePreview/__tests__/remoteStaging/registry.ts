/** Persistent synthetic installations. One SQLite file owns one remote install id. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RemoteAppId } from '../../sync/remote/contract.ts';

export const INSTALL_QUOTA = 20;

export type InstallSlot = {
  key: string;
  account: 'A' | 'B';
  app: RemoteAppId;
  path: string;
  installId?: string;
};

export function stateDir() {
  return process.env.ANYCHESS_STAGING_STATE_DIR?.trim() || '/tmp/anychess-lot05d2b-state';
}

export function campaignId() {
  const existing = process.env.ANYCHESS_REMOTE_CAMPAIGN_ID?.trim();
  if (existing) return existing;
  const id = `c03-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  process.env.ANYCHESS_REMOTE_CAMPAIGN_ID = id;
  return id;
}

export function marker(name: string) {
  return `C03-${campaignId()}-${name}`;
}

function registryPath() {
  return join(stateDir(), 'registry.json');
}

export function readRegistry(): InstallSlot[] {
  try {
    return JSON.parse(readFileSync(registryPath(), 'utf8')) as InstallSlot[];
  } catch {
    return [];
  }
}

export function writeRegistry(slots: InstallSlot[]) {
  mkdirSync(stateDir(), { recursive: true });
  writeFileSync(registryPath(), `${JSON.stringify(slots, null, 2)}\n`);
}

export function slotPath(account: 'A' | 'B', app: RemoteAppId, slot: number) {
  return join(stateDir(), 'dbs', `${account}-${app}-${slot}.db`);
}

export function inventory() {
  const slots = readRegistry();
  const count = (account: 'A' | 'B', app: RemoteAppId) => slots.filter((s) => s.account === account && s.app === app).length;
  return {
    campaignId: campaignId(),
    stateDir: stateDir(),
    slots: slots.map(({ key, account, app, path, installId }) => ({ key, account, app, path, installId, present: existsSync(path) })),
    counts: {
      'A-preview': count('A', 'preview'),
      'A-dev': count('A', 'dev'),
      'B-preview': count('B', 'preview'),
      'B-dev': count('B', 'dev'),
    },
    quota: INSTALL_QUOTA,
  };
}

export function reserveSlot(account: 'A' | 'B', app: RemoteAppId, slot: number): InstallSlot {
  mkdirSync(join(stateDir(), 'dbs'), { recursive: true });
  const key = `${account}-${app}-${slot}`;
  const slots = readRegistry();
  const existing = slots.find((s) => s.key === key);
  if (existing) return existing;
  const used = slots.filter((s) => s.account === account && s.app === app).length;
  if (used >= INSTALL_QUOTA) {
    throw Object.assign(new Error(`blocked: local slot quota ${used}/${INSTALL_QUOTA} for ${account} ${app}`), { blocked: true });
  }
  const created = { key, account, app, path: slotPath(account, app, slot) };
  writeRegistry([...slots, created]);
  return created;
}

export function rememberInstallId(key: string, installId: string) {
  writeRegistry(readRegistry().map((s) => (s.key === key ? { ...s, installId } : s)));
}

export function blockedQuota(error: unknown) {
  const text = error instanceof Error ? error.message : String(error);
  return /quota_exceeded/.test(text);
}
