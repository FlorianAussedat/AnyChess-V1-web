/**
 * Single diagnostic entry used by settings, account and degraded startup.
 * Always reads the physical AsyncStorage backend, never the logical corpus adapter.
 */
import { rawAsyncKeyValueStorage } from './AsyncKeyValueStorage.ts';
import type { KeyValueStorage } from './KeyValueStorage.ts';
import { PREVIEW_ASYNC_STORAGE_CEILING_BYTES } from './storageCauseAnalysis.ts';
import {
  runPhysicalDiagnostic,
  type PhysicalDiagnosticOptions,
  type PhysicalDiagnosticReport,
} from './physicalDiagnostic.ts';
import { loadNativePhysicalProbe } from './physicalStorageProbe.ts';
import type { StorageFailure } from './storageDiagnostics.ts';

export async function runSharedPhysicalDiagnostic(
  options: PhysicalDiagnosticOptions & { storage?: KeyValueStorage } = {},
): Promise<PhysicalDiagnosticReport> {
  // Cold diagnostic must not open AsyncStorage. The Android provider can
  // recreate or delete the database while enumerating keys. File probing stays
  // available, and the key inventory is reported as unavailable.
  const { storage: _ignored, ...diagnosticOptions } = options;
  const closedInventory: KeyValueStorage = {
    getItem: async () => null,
    setItem: async () => undefined,
    removeItem: async () => undefined,
  };
  return runPhysicalDiagnostic(closedInventory, {
    ...diagnosticOptions,
    probe:
      diagnosticOptions.probe ??
      (() => loadNativePhysicalProbe(PREVIEW_ASYNC_STORAGE_CEILING_BYTES)),
    readLastFailure:
      diagnosticOptions.readLastFailure ??
      (() =>
        (
          rawAsyncKeyValueStorage as KeyValueStorage & {
            lastStorageFailure?: () => StorageFailure | null;
          }
        ).lastStorageFailure?.() ?? null),
  });
}
