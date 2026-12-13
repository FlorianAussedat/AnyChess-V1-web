/**
 * Independent Android environment checks for Storage Lab.
 * Exportable even when migration never starts.
 */
import { sha256Hex, probeSha256Backend, utf8ByteLength } from '../personalBackup/integrity.ts';
import { createMemoryLabKv } from './labKv.ts';
import { createAsyncStorageLabKv } from './asyncLabKv.ts';
import { openNativeStorageLab } from './nativeSession.ts';
import { readControl } from '../openingsSqlite/workspaceControl.ts';
import { readNativeFreeDiskBytes } from './diskSpace.ts';
import { isStorageLabRuntime } from './environment.ts';
import {
  readStorageLabGitSha,
  readStorageLabPackage,
  readStorageLabVersionCode,
} from './buildInfo.ts';
import { SHA256_VECTORS } from './sha256Vectors.ts';
import { STORAGE_LAB_ENV_PROBE_DB_NAME } from './constants.ts';
import { probeMemoryAvailability } from './memoryProbe.ts';

export { SHA256_VECTORS } from './sha256Vectors.ts';

export type EnvProbeCheck = {
  id: string;
  status: 'passed' | 'failed' | 'skipped';
  detail: string;
};

export type EnvProbeReport = {
  kind: 'anychess.storage_lab.env_probe.v1';
  package: string | null;
  versionCode: number | null;
  gitSha: string | null;
  generatedAt: string;
  api: Awaited<ReturnType<typeof probeSha256Backend>>;
  checks: EnvProbeCheck[];
  passed: boolean;
};

const ENV_PROBE_DB = STORAGE_LAB_ENV_PROBE_DB_NAME;
const ASYNC_PROBE_KEY = 'lab.env_probe.async.v1';

function push(
  checks: EnvProbeCheck[],
  id: string,
  status: EnvProbeCheck['status'],
  detail: string,
) {
  checks.push({ id, status, detail });
}

export async function runAndroidEnvironmentProbe(): Promise<EnvProbeReport> {
  if (!isStorageLabRuntime()) throw new Error('storage_lab_runtime_required');
  const checks: EnvProbeCheck[] = [];
  const api = await probeSha256Backend();

  try {
    const mismatches: string[] = [];
    for (const v of SHA256_VECTORS) {
      const got = await sha256Hex(v.text);
      if (got !== v.hex) mismatches.push(`${v.label}:sha=${got.slice(0, 12)}`);
      const bytes = utf8ByteLength(v.text);
      if (bytes !== v.utf8Bytes) mismatches.push(`${v.label}:utf8=${bytes}`);
    }
    push(
      checks,
      'sha256_utf8',
      mismatches.length === 0 && api.backend !== 'unavailable' ? 'passed' : 'failed',
      mismatches.length === 0
        ? `backend=${api.backend} vectors=${SHA256_VECTORS.length}`
        : `backend=${api.backend} mismatches=${mismatches.join(',')}`,
    );
  } catch (e) {
    push(checks, 'sha256_utf8', 'failed', e instanceof Error ? e.message : String(e));
  }

  // In-memory KV only — not Android persistence.
  try {
    const kv = createMemoryLabKv();
    await kv.setItem('lab.probe.v1', 'ok');
    const round = await kv.getItem('lab.probe.v1');
    const keys = await kv.getAllKeys();
    push(
      checks,
      'kv_memory',
      round === 'ok' && keys.includes('lab.probe.v1') ? 'passed' : 'failed',
      `memory-only round=${round} keys=${keys.length}`,
    );
  } catch (e) {
    push(checks, 'kv_memory', 'failed', e instanceof Error ? e.message : String(e));
  }

  // Distinct AsyncStorage persistence check (lab-prefixed key only).
  try {
    const kv = await createAsyncStorageLabKv();
    const token = `async-${Date.now()}`;
    await kv.inject(ASYNC_PROBE_KEY, token);
    const round = await kv.getItem(ASYNC_PROBE_KEY);
    await kv.inject(ASYNC_PROBE_KEY, null);
    const cleared = await kv.getItem(ASYNC_PROBE_KEY);
    push(
      checks,
      'kv_asyncstorage',
      round === token && cleared === null ? 'passed' : 'failed',
      `native AsyncStorage lab prefix; wrote=${round === token} cleared=${cleared === null}`,
    );
  } catch (e) {
    push(checks, 'kv_asyncstorage', 'failed', e instanceof Error ? e.message : String(e));
  }

  // Granular SQLite / workspace lifecycle
  try {
    const session = await openNativeStorageLab('guest', {
      reset: true,
      dbName: ENV_PROBE_DB,
    });
    push(
      checks,
      'sqlite_initial_open',
      'passed',
      `reset+create epoch=${session.workspace.epoch} owner=${session.workspace.owner}`,
    );
    push(
      checks,
      'workspace_init',
      session.workspace.created && session.workspace.owner === 'guest' ? 'passed' : 'failed',
      `created=${session.workspace.created} epoch=${session.workspace.epoch}`,
    );

    const marker = `probe-${Date.now()}`;
    const epochBefore = session.workspace.epoch;
    try {
      await session.db.withTransaction(async (tx) => {
        await tx.run('INSERT OR REPLACE INTO meta VALUES(?,?)', ['env.probe', marker]);
      });
      push(checks, 'sqlite_transaction', 'passed', 'commit ok');
    } catch (e) {
      push(
        checks,
        'sqlite_transaction',
        'failed',
        e instanceof Error ? e.message : String(e),
      );
      throw e;
    }

    const before = await session.db.getFirst<{ value: string }>(
      "SELECT value FROM meta WHERE key='env.probe'",
    );
    push(
      checks,
      'sqlite_read_after_commit',
      before?.value === marker ? 'passed' : 'failed',
      `marker_match=${before?.value === marker}`,
    );

    const closedHandle = session.db;
    await session.close();
    push(checks, 'sqlite_close', 'passed', 'closed');

    const reopened = await openNativeStorageLab('guest', {
      reset: false,
      intent: 'reopen',
      dbName: ENV_PROBE_DB,
    });
    push(
      checks,
      'sqlite_reopen',
      reopened.db !== closedHandle ? 'passed' : 'failed',
      `newHandle=${reopened.db !== closedHandle}`,
    );

    const after = await reopened.db.getFirst<{ value: string }>(
      "SELECT value FROM meta WHERE key='env.probe'",
    );
    push(
      checks,
      'sqlite_read_after_reopen',
      after?.value === marker ? 'passed' : 'failed',
      `marker_match=${after?.value === marker}`,
    );

    const control = await readControl(reopened.db);
    const ownerEpochOk =
      control?.owner === 'guest' &&
      control.pending === null &&
      control.epoch === epochBefore &&
      reopened.workspace.epoch === epochBefore &&
      reopened.workspace.created === false;
    push(
      checks,
      'workspace_owner_epoch',
      ownerEpochOk ? 'passed' : 'failed',
      `owner=${control?.owner} epoch=${control?.epoch} expectedEpoch=${epochBefore} created=${reopened.workspace.created}`,
    );

    // Incompatible owner must refuse without masking.
    let refused = false;
    try {
      await openNativeStorageLab('other_owner', {
        reset: false,
        intent: 'reopen',
        dbName: ENV_PROBE_DB,
      });
    } catch (e) {
      refused = e instanceof Error && e.message === 'workspace_changed';
    }
    push(
      checks,
      'workspace_owner_mismatch',
      refused ? 'passed' : 'failed',
      refused ? 'workspace_changed as expected' : 'expected workspace_changed',
    );

    await reopened.close();
  } catch (e) {
    // Ensure a failed early step still appears if not already recorded.
    const ids = new Set(checks.map((c) => c.id));
    for (const id of [
      'sqlite_initial_open',
      'workspace_init',
      'sqlite_transaction',
      'sqlite_read_after_commit',
      'sqlite_close',
      'sqlite_reopen',
      'sqlite_read_after_reopen',
      'workspace_owner_epoch',
      'workspace_owner_mismatch',
    ]) {
      if (!ids.has(id)) {
        push(checks, id, 'failed', e instanceof Error ? e.message : String(e));
      }
    }
  }

  try {
    const disk = await readNativeFreeDiskBytes();
    push(
      checks,
      'disk_space',
      disk.freeBytes != null && disk.freeBytes > 0 ? 'passed' : 'failed',
      `${disk.availability}:${disk.freeBytes ?? 'n/a'} — ${disk.note}`,
    );
  } catch (e) {
    push(checks, 'disk_space', 'failed', e instanceof Error ? e.message : String(e));
  }

  // Reconcile with StorageLabMemory native module (vc7+) — never mark skipped when linked.
  try {
    const pss = await probeMemoryAvailability();
    if (pss.available) {
      push(
        checks,
        'android_pss',
        'passed',
        `native PSS probe linked · sample=${pss.sample.pssKb} KiB · peak=${pss.sample.peakPssKb} KiB · ${pss.sample.note}`,
      );
    } else {
      push(
        checks,
        'android_pss',
        'failed',
        `PSS probe unavailable · ${pss.reason} · ${pss.note}`,
      );
    }
  } catch (e) {
    push(
      checks,
      'android_pss',
      'failed',
      e instanceof Error ? e.message : String(e),
    );
  }

  // android_pss is required when the native module is part of the lab binary.
  const passed = checks.every((c) => c.status === 'passed');

  return {
    kind: 'anychess.storage_lab.env_probe.v1',
    package: readStorageLabPackage(),
    versionCode: readStorageLabVersionCode(),
    gitSha: readStorageLabGitSha(),
    generatedAt: new Date().toISOString(),
    api,
    checks,
    passed,
  };
}

export function envProbeToText(report: EnvProbeReport): string {
  const lines = [
    'AnyChess Storage Lab — environnement Android',
    `package: ${report.package ?? 'n/d'}`,
    `vc: ${report.versionCode ?? 'n/d'}`,
    `git: ${report.gitSha ?? 'n/d'}`,
    `généré: ${report.generatedAt}`,
    `SHA backend: ${report.api.backend}`,
    `TextEncoder=${report.api.textEncoder} subtle=${report.api.webCryptoSubtle} expo-crypto=${report.api.expoCrypto} node:crypto=${report.api.nodeCrypto}`,
    '',
    'Contrôles:',
  ];
  for (const c of report.checks) {
    lines.push(`- [${c.status}] ${c.id}`);
    if (c.detail) lines.push(`    ${c.detail}`);
  }
  lines.push('');
  lines.push(`Résultat global: ${report.passed ? 'passed' : 'failed'}`);
  return lines.join('\n');
}
