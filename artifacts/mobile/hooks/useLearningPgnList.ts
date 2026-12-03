import { useMemo, useState } from 'react';
import type { RepertoireFolder, StoredPgnFile } from '@/lib/repertoire';
import {
  isFileVisibleInLearning,
  pgnMatchesLearningFilter,
  sortLearningPgns,
  type OpeningLearningFilter,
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
};

export function useLearningPgnList(
  folders: readonly RepertoireFolder[],
  files: readonly StoredPgnFile[],
  _masteryTick: number,
) {
  const [filter, setFilter] = useState<OpeningLearningFilter>('all');
  const pedagogy = usePedagogicalMastery(files);

  const items = useMemo(() => {
    void pedagogy.tick;
    void _masteryTick;
    const byFolder = new Map(folders.map((f) => [f.id, f]));
    const rows: LearningPgnListItem[] = files.filter(isFileVisibleInLearning).map((file) => {
      const ped = describeOpeningPgnPedagogy(file, pedagogy.states);
      const view = pedagogyViewAsLegacyMastery(ped);
      return {
        ...view,
        file,
        folder: byFolder.get(file.folderId) ?? null,
        sortName: view.displayName,
        id: file.id,
        masteryRatio: view.ratio,
      };
    });
    return sortLearningPgns(rows);
  }, [files, folders, pedagogy.states, pedagogy.tick, _masteryTick]);

  const counts = useMemo(() => {
    const all = items.length;
    let unmastered = 0;
    let partial = 0;
    let mastered = 0;
    let priority = 0;
    let acquiredLines = 0;
    let learningLines = 0;
    let consolidateLines = 0;
    let unworkedLines = 0;
    for (const item of items) {
      if (item.category === 'unmastered') unmastered += 1;
      else if (item.category === 'partial') partial += 1;
      else mastered += 1;
      if (item.priority) priority += 1;
      acquiredLines += item.acquiredLines;
      learningLines += item.learningLines;
      consolidateLines += item.consolidateLines;
      unworkedLines += item.unworkedLines;
    }
    return {
      unmastered,
      partial,
      mastered,
      priority,
      all,
      acquiredLines,
      learningLines,
      consolidateLines,
      unworkedLines,
    };
  }, [items]);

  const visible = useMemo(
    () =>
      items.filter((item) =>
        pgnMatchesLearningFilter(item.category, item.priority, filter),
      ),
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
