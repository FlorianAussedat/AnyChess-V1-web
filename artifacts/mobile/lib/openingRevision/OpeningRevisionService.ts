/**
 * Facade: load PR05 ledger → reconstruct adaptive states → build session plans.
 */
import { openingStatsStore } from '../openingStats/OpeningStatsStore.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { OpeningExerciseModeId } from '../openingStats/types.ts';
import {
  eligibleReviewLines,
  listReviewPoolEntries,
  type ReviewLinePick,
  type ReviewPoolEntry,
} from '../repertoire/pickReviewLine.ts';
import { openingEnrichmentStore } from '../repertoire/OpeningEnrichmentStore.ts';
import type { RepertoireFolder, StoredPgnFile, RepertoireSide } from '../repertoire/storage/types.ts';
import type { OpeningRevisionClock } from './clock.ts';
import { systemOpeningRevisionClock } from './clock.ts';
import { reconstructAdaptiveMastery } from './reconstruct.ts';
import { buildRevisionCandidates } from './buildCandidates.ts';
import { computeFragilityScores } from './fragility.ts';
import { buildOpeningSessionPlan } from './select.ts';
import { setOpeningSessionPlan } from './sessionQueue.ts';
import type { OpeningRevisionSelectionStrategyId } from './config.ts';
import type { OpeningSessionPlan } from './types.ts';

export async function planOpeningRevisionSession(input: {
  folders: readonly RepertoireFolder[];
  files: readonly StoredPgnFile[];
  strategy: OpeningRevisionSelectionStrategyId;
  exerciseMode: OpeningExerciseModeId;
  count: number;
  side?: RepertoireSide;
  manualKeys?: readonly string[];
  clock?: OpeningRevisionClock;
  rng?: () => number;
}): Promise<OpeningSessionPlan> {
  const clock = input.clock ?? systemOpeningRevisionClock();
  await openingEnrichmentStore.ensureLoaded().catch(() => {});
  const { events, sessions } = await openingStatsStore.loadAll();

  const currentRevisionByLine = new Map<string, number>();
  for (const file of input.files) {
    const rev = openingEnrichmentStore.contentRevisionFor(file.id);
    // Path-level revisions share file contentRevision in this product.
    // Keys filled when candidates are built.
    void rev;
  }

  const reconstructed = reconstructAdaptiveMastery({
    sessions,
    events,
    clock,
    modes: [input.exerciseMode],
  });

  // Stamp current revision map from enrichment for filtering displays.
  for (const state of reconstructed.values()) {
    const cur = openingEnrichmentStore.contentRevisionFor(state.fileId);
    currentRevisionByLine.set(openingStatsLineKey(state.fileId, state.pathId), cur);
  }

  const { repertoireService } = await import('../repertoire/RepertoireService.ts');
  const { openingReviewLineActivationStore } = await import(
    '../repertoire/OpeningReviewLineActivationStore.ts'
  );
  await repertoireService.migrateReviewLineActivation();
  const entries: ReviewPoolEntry[] = openingReviewLineActivationStore.isReady()
    ? listReviewPoolEntries(input.folders, input.files, {
        activation: openingReviewLineActivationStore.getSnapshot(),
      })
    : [];
  const picks: ReviewLinePick[] = eligibleReviewLines(entries, { side: input.side });
  const candidates = buildRevisionCandidates(picks, reconstructed, input.exerciseMode);

  // Align candidate states to current file revision (new content → empty state).
  for (const c of candidates) {
    const cur = openingEnrichmentStore.contentRevisionFor(c.fileId);
    if (c.contentRevision !== cur) {
      c.contentRevision = cur;
      c.state = {
        ...c.state,
        contentRevision: cur,
        scorePercent: null,
        status: 'new',
        intervalIndex: -1,
        intervalDays: null,
        nextDueAtIso: null,
        lastReviewedAtIso: null,
        lastIndependentSuccessAtIso: null,
        independentSuccessCount: 0,
        consecutiveIndependentPerfect: 0,
        outcomeHistory: [],
      };
    }
  }

  const fragilityScores = computeFragilityScores(events, input.exerciseMode, clock.nowMs());
  const plan = buildOpeningSessionPlan({
    strategy: input.strategy,
    candidates,
    count: input.count,
    manualKeys: input.manualKeys,
    fragilityScores,
    clock,
    rng: input.rng,
  });
  setOpeningSessionPlan(plan);
  return plan;
}
