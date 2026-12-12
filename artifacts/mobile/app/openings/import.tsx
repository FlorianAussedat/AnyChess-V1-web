/**
 * Opening PGN import — multivariant expansion (PR04) with confirm summary.
 * Destination defaults to « À classer »; side must be chosen when the folder
 * has no repertoire color.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PgnImportPanel, type PgnImportPayload } from '@/components/library/PgnImportPanel';
import { FolderPickModal } from '@/components/openings/FolderPickModal';
import { NameModal } from '@/components/openings/NameModal';
import { GuestLibraryLock } from '@/components/openings/GuestLibraryLock';
import { OpeningImportConfirmModal } from '@/components/openings/OpeningImportConfirmModal';
import { RepertoireSidePicker } from '@/components/RepertoireSidePicker';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useColors } from '@/hooks/useColors';
import { useRepertoireLibrary } from '@/hooks/useRepertoireLibrary';
import { usePersonalPgnAccess } from '@/hooks/usePersonalPgnAccess';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import { presentAppDialog } from '@/lib/ui/appDialogStore';
import { MAX_OPENINGS_PGN_IMPORT_BATCH } from '@/lib/gameLibrary';
import {
  hasAssignedRepertoireSide,
  isUnfiledOpeningFolder,
  openingImportFilename,
  planOpeningPgnImport,
  repertoireService,
  selectLinesForImport,
  type OpeningImportDuplicatePolicy,
  type OpeningPgnImportPlan,
  type RepertoireSide,
} from '@/lib/repertoire';
import { loadExpandedFolderIds, saveExpandedFolderIds } from '@/lib/repertoire/folderTreeExpanded';
import { localStorageErrorMessageKey } from '@/lib/storage/localStorageErrors';
import { CloudOperationError } from '@/lib/cloud/diagnostics';
import type { MessageKey } from '@/lib/i18n/messages';

function openingsPersistErrorMessage(
  err: unknown,
  t: (key: MessageKey) => string,
): string {
  if (err instanceof CloudOperationError) {
    return t(localStorageErrorMessageKey(err));
  }
  if (err instanceof Error && /^[a-z_]+$/.test(err.message)) {
    return t(localStorageErrorMessageKey(err));
  }
  if (err instanceof Error && err.message.trim()) return err.message;
  return t('cloud.errorLocalStorage');
}

export default function OpeningsImportScreen() {
  const colors = useColors();
  const { t, language } = useTranslation();
  const insets = useAppSafeInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ folderId?: string }>();
  const { folders, createFolder, getAllFiles } = useRepertoireLibrary();
  const access = usePersonalPgnAccess();
  const [destinationId, setDestinationId] = useState<string | null>(
    typeof params.folderId === 'string' ? params.folderId : null,
  );
  const [pickOpen, setPickOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createSide, setCreateSide] = useState<RepertoireSide | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingPlan, setPendingPlan] = useState<OpeningPgnImportPlan | null>(null);
  const [pendingSourceText, setPendingSourceText] = useState<string>('');
  const [importSide, setImportSide] = useState<RepertoireSide | null>(null);
  const [duplicatePolicy, setDuplicatePolicy] =
    useState<OpeningImportDuplicatePolicy>('skip');
  const [subfolderPerGame, setSubfolderPerGame] = useState(false);
  const [nameOverrides, setNameOverrides] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    if (!access.canManage) return;
    let cancelled = false;
    void repertoireService.getUnfiledFolderId().then((id) => {
      if (!cancelled) setDestinationId((current) => current ?? id);
    });
    return () => {
      cancelled = true;
    };
  }, [access.canManage]);

  const destination = folders.find((folder) => folder.id === destinationId) ?? null;
  const destinationLabel = !destination
    ? t('openings.toClassify')
    : isUnfiledOpeningFolder(destination)
      ? t('openings.toClassify')
      : destination.name;

  const showSidePicker = !destination || !hasAssignedRepertoireSide(destination.side);

  useEffect(() => {
    if (destination && hasAssignedRepertoireSide(destination.side)) {
      setImportSide(destination.side);
    }
  }, [destination]);

  const folderSideById = useMemo(() => {
    const map = new Map<string, RepertoireSide | null>();
    for (const f of folders) map.set(f.id, f.side ?? null);
    return map;
  }, [folders]);

  const revealFolder = useCallback(async (folderId: string) => {
    const known = repertoireService.getFolders();
    const ids = new Set(await loadExpandedFolderIds());
    const guard = new Set<string>();
    let current = known.find((folder) => folder.id === folderId);
    while (current && !guard.has(current.id)) {
      guard.add(current.id);
      ids.add(current.id);
      const parentId = current.parentId ?? null;
      current = parentId ? known.find((folder) => folder.id === parentId) : undefined;
    }
    await saveExpandedFolderIds([...ids]);
  }, []);

  const onLoad = useCallback(
    async (payload: PgnImportPayload) => {
      if (payload.kind === 'fen') {
        throw new Error(t('parties.pgnInvalid'));
      }
      if (payload.games.length === 0) {
        throw new Error(t('parties.pgnInvalid'));
      }
      const sourceText = payload.games.map((g) => g.pgnText.trim()).filter(Boolean).join('\n\n');
      const side =
        destination && hasAssignedRepertoireSide(destination.side)
          ? destination.side
          : importSide;
      const plan = planOpeningPgnImport({
        pgnText: sourceText,
        side,
        existingFiles: getAllFiles(),
        destinationFolderId: destinationId,
        folderSideById,
        locale: language === 'en' ? 'en' : 'fr',
      });
      if (plan.sizeError || plan.syntaxError) {
        throw new Error(plan.sizeError || plan.syntaxError || t('parties.pgnInvalid'));
      }
      if (plan.truncated) {
        throw new Error(t('openings.importTooLarge'));
      }
      if (plan.linesDetected === 0 && plan.invalidCount === 0) {
        throw new Error(t('openings.noValidPositions'));
      }
      setPendingSourceText(sourceText);
      setPendingPlan(plan);
      setDuplicatePolicy('skip');
      setSubfolderPerGame(false);
      setNameOverrides(new Map(plan.lines.map((l) => [l.key, l.suggestedName])));
      setConfirmOpen(true);
      // Defer the real write + bilan to OpeningImportConfirmModal.
      return { imported: 0, failed: 0, errors: [], deferred: true };
    },
    [destination, destinationId, folderSideById, getAllFiles, importSide, language, t],
  );

  const persistPlan = useCallback(async () => {
    if (!pendingPlan) return;
    if (duplicatePolicy === 'cancel') {
      setConfirmOpen(false);
      setPendingPlan(null);
      return;
    }
    const side =
      destination && hasAssignedRepertoireSide(destination.side)
        ? destination.side
        : importSide;
    if (!side) {
      setFormError(t('openings.sideRequired'));
      return;
    }
    const lines = selectLinesForImport(pendingPlan, duplicatePolicy);
    if (!lines || lines.length === 0) {
      setConfirmOpen(false);
      setPendingPlan(null);
      presentAppDialog({
        title: t('openings.importSuccess'),
        message: t('openings.importResultSummary', {
          imported: 0,
          skipped: pendingPlan.duplicateCount,
          invalid: pendingPlan.invalidCount,
          destination: destinationLabel,
        }),
        variant: 'info',
        actions: [{ label: t('common.close'), onPress: () => {} }],
      });
      return;
    }

    setBusy(true);
    setFormError(null);
    let importedCount = 0;
    let failedCount = 0;
    let gamesDetected = pendingPlan.gamesDetected;
    let invalidCount = pendingPlan.invalidCount;
    let skippedDuplicates =
      duplicatePolicy === 'skip' ? Math.max(0, pendingPlan.duplicateCount) : 0;
    try {
      const folderId = destinationId ?? (await repertoireService.getUnfiledFolderId());
      // Re-plan with explicit side for duplicate identity if side just chosen.
      const plan = planOpeningPgnImport({
        pgnText: pendingSourceText || lines.map((l) => l.pgnText).join('\n\n'),
        side,
        existingFiles: repertoireService.getAllFiles(),
        destinationFolderId: folderId,
        folderSideById,
        locale: language === 'en' ? 'en' : 'fr',
      });
      gamesDetected = plan.gamesDetected;
      invalidCount = plan.invalidCount;
      const toImport = selectLinesForImport(plan, duplicatePolicy) ?? [];

      skippedDuplicates =
        duplicatePolicy === 'skip'
          ? Math.max(0, plan.duplicateCount)
          : 0;

      const nameByFingerprint = new Map<string, string>();
      for (const line of pendingPlan.lines) {
        const fp = line.identity?.fingerprint;
        if (!fp) continue;
        const override = nameOverrides.get(line.key)?.trim();
        nameByFingerprint.set(fp, override || line.suggestedName);
      }
      const displayNameFor = (line: (typeof toImport)[number], index: number) => {
        const fp = line.identity?.fingerprint;
        const named =
          (fp ? nameByFingerprint.get(fp) : undefined) ||
          nameOverrides.get(line.key)?.trim() ||
          line.suggestedName;
        return named || `L${index + 1}`;
      };

      if (subfolderPerGame && plan.gamesDetected > 1) {
        const byGame = new Map<number, typeof toImport>();
        for (const line of toImport) {
          const list = byGame.get(line.gameIndex) ?? [];
          list.push(line);
          byGame.set(line.gameIndex, list);
        }
        for (const [gameIndex, gameLines] of byGame) {
          const sub = await createFolder(
            t('openings.importGameFolder', { index: gameIndex + 1 }),
            side,
            true,
            folderId,
          );
          const result = await repertoireService.importOpeningLinesBatch(
            sub.id,
            gameLines.map((l, i) => {
              const name = displayNameFor(l, i);
              return {
                filename: openingImportFilename(name, i),
                pgnText: l.pgnText,
                displayName: name,
              };
            }),
          );
          importedCount += result.imported.length;
          failedCount += result.failed;
        }
      } else {
        const result = await repertoireService.importOpeningLinesBatch(
          folderId,
          toImport.map((l, i) => {
            const name = displayNameFor(l, i);
            return {
              filename: openingImportFilename(name, i),
              pgnText: l.pgnText,
              displayName: name,
            };
          }),
        );
        importedCount = result.imported.length;
        failedCount = result.failed;
      }

      if (importedCount <= 0 && failedCount <= 0) {
        throw new Error(t('openings.importNothingSaved'));
      }

      await revealFolder(folderId);
      setConfirmOpen(false);
      setPendingPlan(null);
      setNameOverrides(new Map());
      presentAppDialog({
        title: failedCount > 0 ? t('openings.importPartial') : t('openings.importSuccess'),
        message: t('openings.importResultDetailed', {
          games: gamesDetected,
          lines: importedCount,
          skipped: skippedDuplicates,
          invalid: invalidCount,
          failed: failedCount,
          destination: destinationLabel,
        }),
        variant: 'info',
        actions: [
          {
            label: t('common.close'),
            onPress: () => {
              router.replace('/openings/manage' as Href);
            },
          },
        ],
      });
      router.replace('/openings/manage' as Href);
    } catch (err) {
      const message = openingsPersistErrorMessage(err, t);
      setFormError(message);
      // Always surface a dialog: the confirm modal used to hide formError entirely.
      if (importedCount > 0) {
        presentAppDialog({
          title: t('openings.importPartial'),
          message: `${t('openings.importResultDetailed', {
            games: gamesDetected,
            lines: importedCount,
            skipped: skippedDuplicates,
            invalid: invalidCount,
            failed: failedCount + Math.max(0, (pendingPlan?.linesDetected ?? 0) - importedCount),
            destination: destinationLabel,
          })}\n\n${message}`,
          variant: 'info',
          actions: [{ label: t('common.close'), onPress: () => {} }],
        });
      } else {
        presentAppDialog({
          title: t('openings.importFailedTitle'),
          message,
          variant: 'info',
          actions: [{ label: t('common.close'), onPress: () => {} }],
        });
      }
    } finally {
      setBusy(false);
    }
  }, [
    createFolder,
    destination,
    destinationId,
    destinationLabel,
    duplicatePolicy,
    folderSideById,
    importSide,
    language,
    nameOverrides,
    pendingPlan,
    pendingSourceText,
    revealFolder,
    router,
    subfolderPerGame,
    t,
  ]);

  const submitCreate = useCallback(async () => {
    if (!createSide) {
      setFormError(t('openings.sideRequired'));
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      const folder = await createFolder(nameDraft, createSide, true, null);
      setDestinationId(folder.id);
      setImportSide(createSide);
      setCreateOpen(false);
      setNameDraft('');
    } catch (err) {
      setFormError(openingsPersistErrorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }, [createFolder, createSide, nameDraft, t]);

  if (access.ready && access.locked) {
    return (
      <ScrollView
        style={{ backgroundColor: colors.background }}
        contentContainerStyle={[
          styles.root,
          {
            paddingTop: insets.contentTop,
            paddingBottom: insets.contentBottom + 24,
          },
        ]}
        testID="openings-import-screen"
      >
        <ScreenHeader
          title={t('openings.importTitle')}
          titleNumberOfLines={2}
          backTestID="openings-import-back"
        />
        <GuestLibraryLock />
      </ScrollView>
    );
  }

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.root,
        {
          paddingTop: insets.contentTop,
          paddingBottom: insets.contentBottom + 24,
        },
      ]}
      testID="openings-import-screen"
    >
      <ScreenHeader
        title={t('openings.importTitle')}
        titleNumberOfLines={2}
        backTestID="openings-import-back"
      />
      <Text style={{ color: colors.mutedForeground, fontSize: 13, lineHeight: 18 }}>
        {t('openings.importMultivariantHint')}
      </Text>
      <Pressable
        testID="openings-import-destination"
        accessibilityRole="button"
        onPress={() => setPickOpen(true)}
        style={({ pressed }) => [
          styles.destination,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        <Text style={[styles.destinationLabel, { color: colors.mutedForeground }]}>
          {t('openings.importDestination')}
        </Text>
        <Text style={[styles.destinationName, { color: colors.foreground }]} numberOfLines={2}>
          {destinationLabel}
        </Text>
      </Pressable>
      {showSidePicker ? (
        <View style={{ gap: 6 }}>
          <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
            {t('openings.sidePickerTitle')}
          </Text>
          <RepertoireSidePicker value={importSide} onChange={setImportSide} />
        </View>
      ) : null}
      <PgnImportPanel
        allowFen={false}
        maxGameSelection={MAX_OPENINGS_PGN_IMPORT_BATCH}
        onLoad={onLoad}
      />
      <OpeningImportConfirmModal
        visible={confirmOpen}
        plan={pendingPlan}
        destinationLabel={destinationLabel}
        importSide={importSide}
        onImportSideChange={setImportSide}
        showSidePicker={showSidePicker}
        duplicatePolicy={duplicatePolicy}
        onDuplicatePolicyChange={setDuplicatePolicy}
        subfolderPerGame={subfolderPerGame}
        onSubfolderPerGameChange={setSubfolderPerGame}
        showSubfolderOption={(pendingPlan?.gamesDetected ?? 0) > 1}
        nameOverrides={nameOverrides}
        onNameOverrideChange={(key, name) => {
          setNameOverrides((prev) => {
            const next = new Map(prev);
            next.set(key, name);
            return next;
          });
        }}
        busy={busy}
        error={formError}
        onCancel={() => {
          setConfirmOpen(false);
          setPendingPlan(null);
          setNameOverrides(new Map());
          setFormError(null);
        }}
        onConfirm={() => {
          void persistPlan();
        }}
        onPickDestination={() => setPickOpen(true)}
      />
      <FolderPickModal
        visible={pickOpen}
        folders={folders}
        title={t('openings.importDestination')}
        onSelect={(folderId) => {
          setDestinationId(folderId);
          setPickOpen(false);
        }}
        onCreateFolder={() => {
          setPickOpen(false);
          setNameDraft('');
          setCreateSide(null);
          setFormError(null);
          setCreateOpen(true);
        }}
        onCancel={() => setPickOpen(false)}
      />
      <NameModal
        visible={createOpen}
        title={t('openings.newRepertoire')}
        placeholder={t('openings.namePlaceholder')}
        value={nameDraft}
        onChangeText={setNameDraft}
        onCancel={() => {
          setCreateOpen(false);
          setPickOpen(true);
        }}
        onSubmit={() => {
          void submitCreate();
        }}
        busy={busy}
        error={formError}
        submitLabel={t('openings.create')}
      >
        <View style={{ gap: 8, marginBottom: 8 }}>
          <Text style={{ color: colors.foreground, fontSize: 13, fontFamily: 'Inter_500Medium' }}>
            {t('openings.setSide')}
          </Text>
          <RepertoireSidePicker value={createSide} onChange={setCreateSide} />
        </View>
      </NameModal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    paddingHorizontal: DesignTokens.spacing.screenX,
    gap: 14,
  },
  destination: {
    borderWidth: 1,
    borderRadius: 14,
    minHeight: 56,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 2,
    justifyContent: 'center',
  },
  destinationLabel: { fontSize: 12, fontFamily: 'Inter_500Medium' },
  destinationName: { fontSize: 16, fontFamily: 'Inter_600SemiBold' },
});
