/**
 * Single diagnostic entry used by settings, account and degraded startup.
 * Always reads the physical AsyncStorage backend, never the logical corpus adapter.
 */
import {
  nativeStartupStorage,
  rawAsyncKeyValueStorage,
} from './AsyncKeyValueStorage.ts';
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
  // nativeStartupStorage is the AsyncStorage backend. rawAsyncKeyValueStorage
  // reconstructs shared documents on read and is not a physical inventory.
  const requested = options.storage ?? nativeStartupStorage;
  const storage =
    typeof requested.diagnoseStorage === 'function' ? nativeStartupStorage : requested;
  const { storage: _ignored, ...diagnosticOptions } = options;
  return runPhysicalDiagnostic(storage, {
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
