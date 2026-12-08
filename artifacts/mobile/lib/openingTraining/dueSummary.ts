import { openingStatsStore } from '../openingStats/OpeningStatsStore.ts';
import { openingEnrichmentStore } from '../repertoire/OpeningEnrichmentStore.ts';
import { openingReviewLineActivationStore } from '../repertoire/OpeningReviewLineActivationStore.ts';
import { repertoireService } from '../repertoire/RepertoireService.ts';
import {
  eligibleReviewLines,
  listReviewPoolEntries,
} from '../repertoire/pickReviewLine.ts';
import {
  reconstructSharedOpeningMastery,
  adaptiveStateKey,
  SHARED_OPENING_MODE,
} from '../openingRevision/reconstruct.ts';
import { getActiveCloudEngine } from '../cloud/cloudStore.ts';
import { subscribeKeyValueWrites } from '../storage/AsyncKeyValueStorage.ts';

type Summary = { count: number; expires: number };
let cache: { key: string; work: Promise<Summary | null> } | null = null;
let revision = 0;
const listeners = new Set<() => void>();

subscribeKeyValueWrites((key) => {
  if (
    !/^anychess\.(?:openingStats\.|openingReviewLineActivation\.|openingEnrichments\.|repertoire\.)/.test(
      key,
    )
  )
    return;
  revision += 1;
  cache = null;
  for (const listener of listeners) listener();
});

export function subscribeOpeningDueSummary(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function loadOpeningDueSummary(
  owner: string,
): Promise<Summary | null> {
  const engine = getActiveCloudEngine();
  if (engine.getState().user?.id !== owner) return null;
  const key = `${owner}:${engine.getState().libraryRevision}:${revision}`;
  if (cache?.key === key) {
    const value = await cache.work;
    if (value && value.expires > Date.now()) return value;
    if (cache?.key === key) cache = null;
  }
  const work = (async () => {
    await repertoireService.migrateReviewLineActivation();
    await openingEnrichmentStore.ensureLoaded();
    const { sessions, events } = await openingStatsStore.loadAll();
    if (
      engine !== getActiveCloudEngine() ||
      engine.getState().user?.id !== owner
    )
      return null;
    if (!openingReviewLineActivationStore.isReady()) return null;
    const states = reconstructSharedOpeningMastery({ sessions, events });
    const entries = listReviewPoolEntries(
      repertoireService.getFolders(),
      repertoireService.getAllFiles(),
      {
        activation: openingReviewLineActivationStore.getSnapshot(),
      },
    );
    const now = Date.now();
    let expires = Number.POSITIVE_INFINITY;
    let count = 0;
    for (const pick of eligibleReviewLines(entries)) {
      const version = openingEnrichmentStore.contentRevisionFor(pick.file.id);
      const state = states.get(
        adaptiveStateKey(
          pick.file.id,
          pick.path.id,
          SHARED_OPENING_MODE,
          version,
        ),
      );
      if (!state?.nextDueAtIso) continue;
      const due = Date.parse(state.nextDueAtIso);
      if (due <= now) count += 1;
      else if (due < expires) expires = due;
    }
    return { count, expires };
  })().catch(() => null);
  cache = { key, work };
  return work;
}
