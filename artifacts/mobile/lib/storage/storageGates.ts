/**
 * Lot 02C pass 6 — shared writable gates for score and preferences writers.
 */
import { assertStorageWritable } from './productStorageServices.ts';
import { getCombinedBusyLock } from './storageCoordination.ts';
import { libraryAdmissionBusy } from '../gameLibrary/sqlite/legacyAccess.ts';

/**
 * Soft probe used by UI to show a suspended state without throwing.
 * Writers still must call assertStorageWritable / gateStorageWrite.
 */
export function storageWriteSuspended(): boolean {
  return getCombinedBusyLock() != null || libraryAdmissionBusy();
}

export function gateStorageWrite(context: string): void {
  assertStorageWritable(context);
}
