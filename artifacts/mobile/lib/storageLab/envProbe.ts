/**
 * Independent Android environment checks for Storage Lab.
 * Exportable even when migration never starts.
 */
import { sha256Hex, probeSha256Backend, utf8ByteLength } from '../personalBackup/integrity.ts';
import { createMemoryLabKv } from './labKv.ts';
import { openNativeStorageLab } from './nativeSession.ts';
import { readNativeFreeDiskBytes } from './diskSpace.ts';
import { isStorageLabRuntime } from './environment.ts';
import {
  readStorageLabGitSha,
  readStorageLabPackage,
  readStorageLabVersionCode,
} from './buildInfo.ts';
import { SHA256_VECTORS } from './sha256Vectors.ts';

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
    checks.push({
      id: 'sha256_utf8',
      status: mismatches.length === 0 && api.backend !== 'unavailable' ? 'passed' : 'failed',
      detail:
        mismatches.length === 0
          ? `backend=${api.backend} vectors=${SHA256_VECTORS.length}`
          : `backend=${api.backend} mismatches=${mismatches.join(',')}`,
    });
  } catch (e) {
    checks.push({
      id: 'sha256_utf8',
      status: 'failed',
      detail: e instanceof Error ? e.message : String(e),
    });
  }

  try {
    const kv = createMemoryLabKv();
    await kv.setItem('lab.probe.v1', 'ok');
    const round = await kv.getItem('lab.probe.v1');
    const keys = await kv.getAllKeys();
    checks.push({
      id: 'kv_synthetic',
      status: round === 'ok' && keys.includes('lab.probe.v1') ? 'passed' : 'failed',
      detail: `round=${round} keys=${keys.length}`,
    });
  } catch (e) {
    checks.push({
      id: 'kv_synthetic',
      status: 'failed',
      detail: e instanceof Error ? e.message : String(e),
    });
  }

  try {
    const session = await openNativeStorageLab('guest', {
      reset: true,
      dbName: 'anychess_storage_lab_env_probe.db',
    });
    const marker = `probe-${Date.now()}`;
    await session.db.withTransaction(async (tx) => {
      await tx.run('INSERT OR REPLACE INTO meta VALUES(?,?)', ['env.probe', marker]);
    });
    const before = await session.db.getFirst<{ value: string }>(
      "SELECT value FROM meta WHERE key='env.probe'",
    );
    const closed = session.db;
    await session.close();
    const reopened = await openNativeStorageLab('guest', {
      reset: false,
      dbName: 'anychess_storage_lab_env_probe.db',
    });
    const after = await reopened.db.getFirst<{ value: string }>(
      "SELECT value FROM meta WHERE key='env.probe'",
    );
    const sameHandle = reopened.db === closed;
    await reopened.close().catch(() => {});
    checks.push({
      id: 'sqlite_tx_reopen',
      status:
        before?.value === marker && after?.value === marker && !sameHandle ? 'passed' : 'failed',
      detail: `before=${before?.value === marker} after=${after?.value === marker} newHandle=${!sameHandle}`,
    });
  } catch (e) {
    checks.push({
      id: 'sqlite_tx_reopen',
      status: 'failed',
      detail: e instanceof Error ? e.message : String(e),
    });
  }

  try {
    const disk = await readNativeFreeDiskBytes();
    checks.push({
      id: 'disk_space',
      status: disk.freeBytes != null && disk.freeBytes > 0 ? 'passed' : 'failed',
      detail: `${disk.availability}:${disk.freeBytes ?? 'n/a'} — ${disk.note}`,
    });
  } catch (e) {
    checks.push({
      id: 'disk_space',
      status: 'failed',
      detail: e instanceof Error ? e.message : String(e),
    });
  }

  checks.push({
    id: 'android_pss',
    status: 'skipped',
    detail: 'No dedicated native PSS probe in this lab build (documented unavailable).',
  });

  const passed = checks
    .filter((c) => c.id !== 'android_pss')
    .every((c) => c.status === 'passed');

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
