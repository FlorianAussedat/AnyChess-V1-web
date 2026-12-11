import { useCallback, useState } from 'react';
import { ScrollView, Text } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ScreenHeader } from '@/components/ScreenHeader';
import { scoreKnowledge, scoreLine } from '@/lib/openingScore/episode';
import { openingEnrichmentStore } from '@/lib/repertoire/OpeningEnrichmentStore';
import { RevisionScoreLine } from '@/components/openings/RevisionScore';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { useRepertoireLibrary } from '@/hooks/useRepertoireLibrary';
import { cachedTrainingPathsForPgn, repertoireService } from '@/lib/repertoire';

export default function ScoreLineScreen() {
  const { fileId, pathId } = useLocalSearchParams<{ fileId: string; pathId: string }>();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const colors = useColors();
  const { t, language } = useTranslation();
  useRepertoireLibrary();
  const knowledgeLabels = {
    acquired: 'openings.lineAcquiredLabel',
    consolidate: 'openings.statsMetricConsolidate',
    learning: 'openings.statsMetricLearning',
    unworked: 'openings.statsMetricUnworked',
  } as const;
  const [knowledge, setKnowledge] = useState<Awaited<ReturnType<typeof scoreKnowledge>>>();
  useFocusEffect(useCallback(() => {
    let mounted = true;
    if (fileId && pathId) void openingEnrichmentStore.ensureLoaded()
      .then(() => scoreKnowledge(scoreLine(fileId, pathId))).then(state => {
      if (mounted) setKnowledge(state);
    }).catch(() => {});
    return () => { mounted = false; };
  }, [fileId, pathId]));
  if (!fileId || !pathId) return null;
  const file = repertoireService.getFile(fileId);
  const folder = file && repertoireService.getFolder(file.folderId);
  const path = file && cachedTrainingPathsForPgn(file.pgnText).find(candidate => candidate.id === pathId);
  const name = file?.displayName ?? file?.filename ?? (language === 'fr' ? 'Ligne archivée' : 'Archived line');
  const side = folder?.side === 'white' ? t('common.whites') :
    folder?.side === 'black' ? t('common.blacks') : null;
  return <ScrollView style={{ backgroundColor: colors.background }}
    contentContainerStyle={{ paddingTop: contentTop, paddingBottom: contentBottom, paddingHorizontal: 16, gap: 10 }}>
    <ScreenHeader title={name} subtitle={[folder?.name, side].filter(Boolean).join(' · ')} />
    <Text style={{ color: colors.mutedForeground }}>{path?.sans.join(' ') ?? pathId.split('|').at(-1)}</Text>
    {path && knowledge && <Text style={{ color: colors.mutedForeground }}>
      {t(knowledgeLabels[knowledge])}
    </Text>}
    <RevisionScoreLine line={{ fileId, pathId }} />
  </ScrollView>;
}
