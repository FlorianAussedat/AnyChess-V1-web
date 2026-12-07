/**
 * Lot 03 — folder-level learning partition + child activation counts.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  cachedTrainingPathsForPgn,
  folderActivationCounts,
  isLineActivatedForReview,
  learningPartitionCounts,
  openingReviewLineActivationStore,
  repertoireService,
  type FolderActivationCounts,
  type LearningPartitionCounts,
} from '@/lib/repertoire';
import { usePedagogicalMastery } from '@/hooks/usePedagogicalMastery';
import { openingLineKey } from '@/lib/repertoire/openingMastery';

export type FolderChildActivation = {
  id: string;
  name: string;
  totalLines: number;
  activatedLines: number;
  triState: FolderActivationCounts['triState'];
};

export function useFolderLearningProgress(folderId: string | null | undefined) {
  const [activationTick, setActivationTick] = useState(0);
  const files = useMemo(
    () => (folderId ? repertoireService.getFilesInSubtree(folderId) : []),
    [folderId, activationTick],
  );
  const pedagogy = usePedagogicalMastery(files);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await repertoireService.ensureLoaded();
      await openingReviewLineActivationStore.ensureLoaded();
      await repertoireService.migrateReviewLineActivation();
      if (!cancelled) setActivationTick((t) => t + 1);
    })();
    const unsub = openingReviewLineActivationStore.subscribe(() => {
      if (!cancelled) setActivationTick((t) => t + 1);
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [folderId]);

  return useMemo(() => {
    if (!folderId) {
      return {
        lineCount: 0,
        partition: learningPartitionCounts([]),
        children: [] as FolderChildActivation[],
        activationTick,
        refreshActivation: () => setActivationTick((t) => t + 1),
      };
    }
    const snap = openingReviewLineActivationStore.getSnapshot();
    const folders = repertoireService.getFolders();
    const childFolders = folders.filter((f) => f.parentId === folderId);

    const lines: {
      activated: boolean;
      knowledge: 'unworked' | 'learning' | 'acquired' | 'consolidate';
    }[] = [];

    for (const file of files) {
      for (const path of cachedTrainingPathsForPgn(file.pgnText)) {
        const activated = isLineActivatedForReview(snap, file.id, path.id);
        const st =
          pedagogy.states.get(openingLineKey(file.id, path.id))?.state ?? 'unworked';
        lines.push({ activated, knowledge: st });
      }
    }

    const partition: LearningPartitionCounts = learningPartitionCounts(lines);
    const children: FolderChildActivation[] = childFolders.map((child) => {
      const childFiles = repertoireService.getFilesInSubtree(child.id);
      let total = 0;
      let activated = 0;
      for (const file of childFiles) {
        for (const path of cachedTrainingPathsForPgn(file.pgnText)) {
          total += 1;
          if (isLineActivatedForReview(snap, file.id, path.id)) activated += 1;
        }
      }
      const counts = folderActivationCounts(total, activated);
      return {
        id: child.id,
        name: child.name,
        totalLines: counts.totalLines,
        activatedLines: counts.activatedLines,
        triState: counts.triState,
      };
    });

    return {
      lineCount: lines.length,
      partition,
      children,
      activationTick,
      refreshActivation: () => setActivationTick((t) => t + 1),
    };
  }, [activationTick, files, folderId, pedagogy.states, pedagogy.tick]);
}
