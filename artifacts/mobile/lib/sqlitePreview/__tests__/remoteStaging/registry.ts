/** Persistent synthetic installations. One SQLite file owns one remote install id. */
import { existsSync, renameSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RemoteAppId } from '../../sync/remote/contract.ts';

export const INSTALL_QUOTA = 20;

/** Fixed slots. A campaign never allocates a new slot outside this plan. */
export const SLOT_PLAN: Record<string, number[]> = {
  'A-preview': [1, 2, 3],
  'A-dev': [1],
  'B-preview': [1, 2, 3, 4],
  'B-dev': [1],
};

export type InstallSlot = {
  key: string;
  account: 'A' | 'B';
  app: RemoteAppId;
  slot: number;
  path: string;
  installId?: string;
  synthetic: true;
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
  if (!existsSync(registryPath())) return [];
  const slots: InstallSlot[] = JSON.parse(readFileSync(registryPath(), 'utf8'));
  if (!Array.isArray(slots)) throw new Error('invalid installation registry');
  const keys = new Set<string>();
  const ids = new Set<string>();
  for (const s of slots) {
    const space = spaceKey(s.account, s.app);
    if (!SLOT_PLAN[space]?.includes(s.slot) || s.key !== space + '-' + s.slot ||
        s.path !== slotPath(s.account, s.app, s.slot) || !s.synthetic || keys.has(s.key) ||
        (s.installId !== undefined && (!s.installId || typeof s.installId !== 'string' || ids.has(s.installId)))) {
      throw new Error('invalid installation registry entry');
    }
    keys.add(s.key);
    if (s.installId) ids.add(s.installId);
  }
  return slots;
}

export function writeRegistry(slots: InstallSlot[]) {
  mkdirSync(stateDir(), { recursive: true });
  const tmp = registryPath() + "." + process.pid;
  writeFileSync(tmp, `${JSON.stringify(slots, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, registryPath());
}

export function slotPath(account: 'A' | 'B', app: RemoteAppId, slot: number) {
  return join(stateDir(), 'dbs', `${account}-${app}-${slot}.db`);
}

export function spaceKey(account: 'A' | 'B', app: RemoteAppId) {
  return `${account}-${app}`;
}

export function plannedCapacity(account: 'A' | 'B', app: RemoteAppId) {
  return SLOT_PLAN[spaceKey(account, app)]?.length ?? 0;
}

export function inventory() {
  const slots = readRegistry();
  const count = (account: 'A' | 'B', app: RemoteAppId) => slots.filter((s) => s.account === account && s.app === app).length;
  const missing = (account: 'A' | 'B', app: RemoteAppId) =>
    (SLOT_PLAN[spaceKey(account, app)] ?? []).filter((slot) => !existsSync(slotPath(account, app, slot)));
  return {
    campaignId: campaignId(),
    stateDir: stateDir(),
    quota: INSTALL_QUOTA,
    plan: SLOT_PLAN,
    slots: slots.map(({ key, account, app, slot, path, installId, synthetic }) => ({
      key, account, app, slot, path, installId, synthetic, present: existsSync(path),
    })),
    counts: {
      'A-preview': count('A', 'preview'),
      'A-dev': count('A', 'dev'),
      'B-preview': count('B', 'preview'),
      'B-dev': count('B', 'dev'),
    },
    missingDatabases: {
      'A-preview': missing('A', 'preview'),
      'A-dev': missing('A', 'dev'),
      'B-preview': missing('B', 'preview'),
      'B-dev': missing('B', 'dev'),
    },
  };
}

export function writeInventory(path: string) {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, `${JSON.stringify(inventory(), null, 2)}\n`);
}

export function reserveSlot(account: 'A' | 'B', app: RemoteAppId, slot: number): InstallSlot {
  const allowed = SLOT_PLAN[spaceKey(account, app)] ?? [];
  if (!allowed.includes(slot)) {
    throw Object.assign(new Error(`blocked: slot ${slot} is outside the plan for ${account} ${app}`), { blocked: true });
  }
  mkdirSync(join(stateDir(), 'dbs'), { recursive: true });
  const key = `${account}-${app}-${slot}`;
  const slots = readRegistry();
  const existing = slots.find((s) => s.key === key);
  if (existing) {
    if (existing.path !== slotPath(account, app, slot)) {
      throw new Error(`slot ${key} path changed`);
    }
    if (existing.installId && !existsSync(existing.path)) {
      throw Object.assign(new Error('blocked: missing registered database ' + key), { blocked: true });
    }
    return existing;
  }
  if (existsSync(slotPath(account, app, slot))) throw new Error('unregistered database ' + key);
  const used = slots.filter((s) => s.account === account && s.app === app).length;
  if (used >= INSTALL_QUOTA || used >= allowed.length) {
    throw Object.assign(new Error(`blocked: local slot quota ${used}/${INSTALL_QUOTA} for ${account} ${app}`), { blocked: true });
  }
  const created: InstallSlot = { key, account, app, slot, path: slotPath(account, app, slot), synthetic: true };
  writeRegistry([...slots, created]);
  return created;
}

export function rememberInstallId(key: string, installId: string) {
  const slots = readRegistry();
  const current = slots.find((s) => s.key === key);
  if (!current || !installId) throw new Error("missing installation identity");
  if (slots.some(s => s.key !== key && s.installId === installId)) throw new Error("duplicate installation identity");
  if (current.installId === installId) return;
  if (current.installId && current.installId !== installId) {
    throw new Error(`install id changed for ${key}; one SQLite file must keep one identity`);
  }
  writeRegistry(slots.map((s) => (s.key === key ? { ...s, installId } : s)));
}

export function blockedQuota(error: unknown) {
  const text = error instanceof Error ? error.message : String(error);
  return /quota_exceeded/.test(text);
}

export function slotMode(path: string): 'virgin-local' | 'resume' {
  return existsSync(path) ? 'resume' : 'virgin-local';
}
