import React, { useMemo } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useTranslation } from '@/hooks/useTranslation';
import { useRepertoireLibrary } from '@/hooks/useRepertoireLibrary';
import { usePersonalPgnAccess } from '@/hooks/usePersonalPgnAccess';
import { useOpeningMastery } from '@/hooks/useOpeningMastery';
import { useLearningPgnList } from '@/hooks/useLearningPgnList';
import { isUnfiledOpeningFolder, learningFilesInFolder } from '@/lib/repertoire';
import { ScreenHeader } from '@/components/ScreenHeader';
import { GuestLibraryLock } from '@/components/openings/GuestLibraryLock';
import { OpeningFolderBreadcrumb } from '@/components/openings/OpeningFolderBreadcrumb';
import { LearningMasteryFilters, emptyFilterCopy } from '@/components/openings/LearningMasteryFilters';
import { LearningPgnCard } from '@/components/openings/LearningPgnCard';
import { EclipseFocusTokens } from '@/constants/eclipseFocusTokens';
import { FolderSheetCompactCard } from '@/components/openings/folderSheet/FolderSheetCompactCard';
import { FolderLearningProgressCard } from '@/components/openings/FolderLearningProgressCard';
import { useFolderLearningProgress } from '@/hooks/useFolderLearningProgress';

export default function LearnFolderScreen() {
  const colors = useColors();
  const { t } = useTranslation();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const router = useRouter();
  const { folderId } = useLocalSearchParams<{ folderId: string }>();
  const { ready, getFolder, getSubtreeFiles, folders, setFilePriority } = useRepertoireLibrary();
  const access = usePersonalPgnAccess();
  const mastery = useOpeningMastery();
  const learningProgress = useFolderLearningProgress(folderId);

  const folder = folderId ? getFolder(folderId) : null;
  const files = useMemo(
    () => (folderId ? learningFilesInFolder(getSubtreeFiles(folderId), folderId, folders) : []),
    [folderId, folders, getSubtreeFiles],
  );
  const { filter, setFilter, visible, counts } = useLearningPgnList(
    folders,
    files,
    mastery.tick,
  );

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: colors.background,
          paddingTop: contentTop,
          paddingBottom: contentBottom,
        },
      ]}
    >
      <ScreenHeader
        onBack={() => {
          if (router.canGoBack()) router.back();
          else router.replace('/openings/learn' as Href);
        }}
        title={t('openings.learn')}
      />
      {folderId && folder ? (
        <OpeningFolderBreadcrumb
          folders={folders}
          folderId={folderId}
          onNavigateRoot={() => router.replace('/openings/learn' as Href)}
          onNavigateFolder={(id) =>
            router.replace(`/openings/${encodeURIComponent(id)}` as Href)
          }
        />
      ) : null}
      <Text
        style={[styles.folderName, { color: colors.foreground }]}
        testID="learn-folder-title"
      >
        {folder
          ? isUnfiledOpeningFolder(folder)
            ? t('openings.toClassify')
            : folder.name
          : t('openings.folderMissing')}
      </Text>
      <Text style={[styles.hint, { color: colors.mutedForeground }]}>
        {t('openings.learnSubtreeHint')}
      </Text>

      {!access.ready || !ready ? (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : access.locked ? (
        <GuestLibraryLock />
      ) : (
        <ScrollView contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}>
          {folderId && folder && !isUnfiledOpeningFolder(folder) ? (
            <FolderSheetCompactCard folderId={folderId} />
          ) : null}
          {folderId && folder && !isUnfiledOpeningFolder(folder) ? (
            <FolderLearningProgressCard
              folderName={folder.name}
              lineCount={learningProgress.lineCount}
              partition={learningProgress.partition}
              childFolders={learningProgress.children}
              onOpenChild={(id) =>
                router.push(`/openings/${encodeURIComponent(id)}` as Href)
              }
              onManageActivations={() =>
                router.push(
                  `/openings/manage?folderId=${encodeURIComponent(folderId)}` as Href,
                )
              }
              onContinueLearning={() =>
                router.push(
                  `/openings/continue?folderId=${encodeURIComponent(folderId)}&from=learn` as Href,
                )
              }
              onOpenSheet={() =>
                router.push(
                  `/openings/folder-sheet?folderId=${encodeURIComponent(folderId)}` as Href,
                )
              }
            />
          ) : null}
          <LearningMasteryFilters value={filter} counts={counts} onChange={setFilter} />
          {visible.length === 0 ? (
            <Text
              style={[styles.empty, { color: colors.mutedForeground }]}
              testID="learn-folder-filter-empty"
            >
              {t(emptyFilterCopy(filter))}
            </Text>
          ) : (
            visible.map((item) => (
              <LearningPgnCard
                key={item.id}
                view={item}
                onPress={() =>
                  router.push(`/openings/study?fileId=${encodeURIComponent(item.id)}` as Href)
                }
                onTogglePriority={() => {
                  void setFilePriority(item.id, !item.priority);
                }}
                testID={`learn-pgn-${item.id}`}
              />
            ))
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingHorizontal: EclipseFocusTokens.spacing.screenX,
    gap: EclipseFocusTokens.spacing.md,
  },
  folderName: {
    fontSize: EclipseFocusTokens.typography.pageTitle - 4,
    lineHeight: 28,
    fontFamily: EclipseFocusTokens.typography.weightBold,
  },
  list: { gap: EclipseFocusTokens.spacing.md, paddingBottom: 20 },
  hint: {
    fontSize: EclipseFocusTokens.typography.secondary,
    lineHeight: 18,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
  },
  empty: {
    fontSize: EclipseFocusTokens.typography.body,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
    textAlign: 'center',
    paddingVertical: 28,
    lineHeight: 20,
  },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
