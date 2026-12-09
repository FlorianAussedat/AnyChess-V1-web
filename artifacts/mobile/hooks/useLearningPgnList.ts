import { useEffect, useMemo, useState } from 'react';
import type { RepertoireFolder, StoredPgnFile } from '@/lib/repertoire';
import {
  isFileVisibleInLearning,
  isLineActivatedForReview,
  openingReviewLineActivationStore,
  sortLearningPgns,
  type OpeningProgressFilter,
} from '@/lib/repertoire';
import {
  describeOpeningPgnPedagogy,
  pedagogyViewAsLegacyMastery,
} from '@/lib/openingPedagogy';
import { usePedagogicalMastery } from './usePedagogicalMastery';

export type LearningPgnListItem = ReturnType<typeof pedagogyViewAsLegacyMastery> & {
  file: StoredPgnFile;
  folder: RepertoireFolder | null;
  sortName: string;
  id: string;
  masteryRatio: number;
  activatedLines: number;
  inactiveLines: number;
  /** Exclusive lot-03 partition counts for this PGN (training paths). */
  partition: {
    toDiscover: number;
    inLearning: number;
    knownInactive: number;
    activatedReview: number;
  };
};

function matchesProgressFilter(
  item: LearningPgnListItem,
  filter: OpeningProgressFilter,
): boolean {
  if (filter === 'all') return true;
  if (filter === 'to-discover') return item.partition.toDiscover > 0;
  if (filter === 'in-learning') return item.partition.inLearning > 0;
  if (filter === 'known') return item.partition.knownInactive > 0;
  if (filter === 'activated') return item.partition.activatedReview > 0;
  if (filter === 'not-activated')
    return (
      item.partition.toDiscover +
        item.partition.inLearning +
        item.partition.knownInactive >
      0
    );
  return true;
}

export function useLearningPgnList(
  folders: readonly RepertoireFolder[],
  files: readonly StoredPgnFile[],
  _masteryTick: number,
) {
  const [filter, setFilter] = useState<OpeningProgressFilter>('all');
  const [activationTick, setActivationTick] = useState(0);
  const pedagogy = usePedagogicalMastery(files);

  useEffect(() => {
    let cancelled = false;
    void openingReviewLineActivationStore.ensureLoaded().then(() => {
      if (!cancelled) setActivationTick((n) => n + 1);
    });
    const unsub = openingReviewLineActivationStore.subscribe(() => {
      if (!cancelled) setActivationTick((n) => n + 1);
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [files]);

  const items = useMemo(() => {
    void pedagogy.tick;
    void _masteryTick;
    void activationTick;
    const snap = openingReviewLineActivationStore.getSnapshot();
    const byFolder = new Map(folders.map((f) => [f.id, f]));
    const rows: LearningPgnListItem[] = files.filter(isFileVisibleInLearning).map((file) => {
      const ped = describeOpeningPgnPedagogy(file, pedagogy.states);
      const view = pedagogyViewAsLegacyMastery(ped);
      let activatedLines = 0;
      let inactiveLines = 0;
      const partition = {
        toDiscover: 0,
        inLearning: 0,
        knownInactive: 0,
        activatedReview: 0,
      };
      for (const line of view.lines) {
        const activated = isLineActivatedForReview(snap, file.id, line.path.id);
        if (activated) activatedLines += 1;
        else inactiveLines += 1;
        if (activated) {
          partition.activatedReview += 1;
        } else if (line.pedagogicalState === 'learning') {
          partition.inLearning += 1;
        } else if (
          line.pedagogicalState === 'acquired' ||
          line.pedagogicalState === 'consolidate'
        ) {
          partition.knownInactive += 1;
        } else {
          partition.toDiscover += 1;
        }
      }
      return {
        ...view,
        file,
        folder: byFolder.get(file.folderId) ?? null,
        sortName: view.displayName,
        id: file.id,
        masteryRatio: view.ratio,
        activatedLines,
        inactiveLines,
        partition,
      };
    });
    return sortLearningPgns(rows);
  }, [files, folders, pedagogy.states, pedagogy.tick, _masteryTick, activationTick]);

  const counts = useMemo(() => {
    const all = items.length;
    let toDiscover = 0;
    let inLearning = 0;
    let known = 0;
    let activated = 0;
    let notActivated = 0;
    let acquiredLines = 0;
    let learningLines = 0;
    let consolidateLines = 0;
    let unworkedLines = 0;
    for (const item of items) {
      // Knowledge / activation chips use training-path units (same as the
      // folder progress card), not PGN-file counts.
      toDiscover += item.partition.toDiscover;
      inLearning += item.partition.inLearning;
      known += item.partition.knownInactive;
      activated += item.partition.activatedReview;
      notActivated +=
        item.partition.toDiscover +
        item.partition.inLearning +
        item.partition.knownInactive;
      acquiredLines += item.acquiredLines;
      learningLines += item.learningLines;
      consolidateLines += item.consolidateLines;
      unworkedLines += item.unworkedLines;
    }
    return {
      all,
      'to-discover': toDiscover,
      'in-learning': inLearning,
      known,
      activated,
      'not-activated': notActivated,
      acquiredLines,
      learningLines,
      consolidateLines,
      unworkedLines,
    };
  }, [items]);

  const visible = useMemo(
    () => items.filter((item) => matchesProgressFilter(item, filter)),
    [filter, items],
  );

  return {
    filter,
    setFilter,
    items,
    visible,
    counts,
    pedagogyReady: pedagogy.ready,
    reloadPedagogy: pedagogy.reload,
  };
}
