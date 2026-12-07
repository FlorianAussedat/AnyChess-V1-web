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
};

function matchesProgressFilter(
  item: LearningPgnListItem,
  filter: OpeningProgressFilter,
): boolean {
  if (filter === 'all') return true;
  if (filter === 'to-discover') return item.unworkedLines > 0;
  if (filter === 'in-learning') return item.learningLines > 0;
  if (filter === 'known')
    return item.acquiredLines + item.consolidateLines > 0;
  if (filter === 'activated') return item.activatedLines > 0;
  if (filter === 'not-activated') return item.inactiveLines > 0;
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
      for (const path of view.paths) {
        if (isLineActivatedForReview(snap, file.id, path.id)) activatedLines += 1;
        else inactiveLines += 1;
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
      if (item.unworkedLines > 0) toDiscover += 1;
      if (item.learningLines > 0) inLearning += 1;
      if (item.acquiredLines + item.consolidateLines > 0) known += 1;
      if (item.activatedLines > 0) activated += 1;
      if (item.inactiveLines > 0) notActivated += 1;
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
      // Legacy line totals still useful for callers.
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
