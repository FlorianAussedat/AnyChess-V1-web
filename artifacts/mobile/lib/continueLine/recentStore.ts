/**
 * App wiring for Continue-la-ligne persistence (AsyncStorage).
 * Keep separate from pure logic so Node tests never load React Native modules.
 */
import { defaultKeyValueStorage } from '@/lib/storage';
import { ContinueLineRecentStorage } from './ContinueLineRecentStorage';
import { privateStoreFacade } from '../sqlitePreview/privateStoreRegistry.ts';

const historicalContinueLineRecentStorage = new ContinueLineRecentStorage(
  defaultKeyValueStorage,
);
export const continueLineRecentStorage: ContinueLineRecentStorage = privateStoreFacade(
  historicalContinueLineRecentStorage,
  'continueLineRecent',
);
