import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { EclipseChip } from '@/components/openings/eclipse';
import { EclipseFocusTokens } from '@/constants/eclipseFocusTokens';
import type { OpeningProgressFilter } from '@/lib/repertoire';
import { useTranslation } from '@/hooks/useTranslation';

type Counts = Record<OpeningProgressFilter, number>;

const FILTERS: OpeningProgressFilter[] = [
  'all',
  'to-discover',
  'in-learning',
  'known',
  'activated',
  'not-activated',
];

const LABEL: Record<
  OpeningProgressFilter,
  | 'openings.filterAllLines'
  | 'openings.filterToDiscover'
  | 'openings.filterInLearning'
  | 'openings.filterKnown'
  | 'openings.filterActivated'
  | 'openings.filterNotActivated'
> = {
  all: 'openings.filterAllLines',
  'to-discover': 'openings.filterToDiscover',
  'in-learning': 'openings.filterInLearning',
  known: 'openings.filterKnown',
  activated: 'openings.filterActivated',
  'not-activated': 'openings.filterNotActivated',
};

type Props = {
  value: OpeningProgressFilter;
  counts: Counts;
  onChange: (filter: OpeningProgressFilter) => void;
};

export function LearningMasteryFilters({ value, counts, onChange }: Props) {
  const { t } = useTranslation();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      testID="learn-mastery-filters"
    >
      {FILTERS.map((filter) => (
        <EclipseChip
          key={filter}
          label={`${t(LABEL[filter])} ${counts[filter]}`}
          active={value === filter}
          onPress={() => onChange(filter)}
          testID={`learn-filter-${filter}`}
        />
      ))}
    </ScrollView>
  );
}

export function emptyFilterCopy(
  filter: OpeningProgressFilter,
):
  | 'openings.emptyFilterAll'
  | 'openings.emptyFilterUnmastered'
  | 'openings.emptyFilterPartial'
  | 'openings.emptyFilterMastered' {
  if (filter === 'to-discover') return 'openings.emptyFilterUnmastered';
  if (filter === 'in-learning') return 'openings.emptyFilterPartial';
  if (filter === 'known') return 'openings.emptyFilterMastered';
  return 'openings.emptyFilterAll';
}

const styles = StyleSheet.create({
  row: {
    gap: EclipseFocusTokens.spacing.sm,
    paddingVertical: 2,
  },
});
