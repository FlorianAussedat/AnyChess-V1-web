/**
 * Pedagogical folder sheet — compact entry opens view or edit.
 * Never mutates source PGNs. Linked by stable folder id.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useTranslation } from '@/hooks/useTranslation';
import { useRepertoireLibrary } from '@/hooks/useRepertoireLibrary';
import { ScreenHeader } from '@/components/ScreenHeader';
import { DesignTokens } from '@/constants/designTokens';
import { presentAppDialog } from '@/lib/ui/appDialogStore';
import { requestChessExport } from '@/lib/files/presentChessExport';
import { Share } from 'react-native';
import {
  candidatesFromPlainText,
  collectFolderSheetPgnCandidates,
  dedupeImportCandidates,
  candidateFromManualFen,
  exportFolderSheetJson,
  exportFolderSheetPlainText,
  isUnfiledOpeningFolder,
  openingFolderSheetStore,
  repertoireSideToOrientation,
  sheetFingerprints,
  sheetHasContent,
  studyHrefForLink,
  visibleFolderSheetSections,
  type FolderSheet,
  type FolderSheetBlock,
  type FolderSheetImportCandidate,
  type FolderSheetSection,
  type FolderSheetSectionKind,
} from '@/lib/repertoire';
import {
  FOLDER_SHEET_ADDABLE_KINDS,
  folderSheetSectionMessageKey,
  folderSheetSourceMessageKey,
} from '@/lib/repertoire/folderSheetLabels';
import { pickTextFile } from '@/lib/repertoire/pickTextFile';
import { FolderSheetMarkdown } from '@/components/openings/folderSheet/FolderSheetMarkdown';
import { FolderSheetPositionBoard } from '@/components/openings/folderSheet/FolderSheetPositionBoard';
import { FolderSheetGamePickModal } from '@/components/openings/folderSheet/FolderSheetGamePickModal';

type Mode = 'view' | 'edit';

export default function FolderSheetScreen() {
  const colors = useColors();
  const { t } = useTranslation();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{
    folderId?: string;
    mode?: string;
    create?: string;
  }>();
  const folderId = Array.isArray(params.folderId) ? params.folderId[0] : params.folderId;
  const initialMode: Mode = params.mode === 'edit' || params.create === '1' ? 'edit' : 'view';
  const { ready, getFolder, getSubtreeFiles, getAllFiles } = useRepertoireLibrary();

  const [mode, setMode] = useState<Mode>(initialMode);
  const [sheet, setSheet] = useState<FolderSheet | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [targetSectionId, setTargetSectionId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importCandidates, setImportCandidates] = useState<FolderSheetImportCandidate[]>([]);
  const [selectedImport, setSelectedImport] = useState<Set<string>>(new Set());
  const [pgnExtractOpen, setPgnExtractOpen] = useState(false);
  const [sectionPickerOpen, setSectionPickerOpen] = useState(false);
  const [fenDraft, setFenDraft] = useState('');
  const [fenNote, setFenNote] = useState('');
  const [fenOrientBlack, setFenOrientBlack] = useState(false);
  const [refUrl, setRefUrl] = useState('');
  const [refCitation, setRefCitation] = useState('');
  const [modelOpen, setModelOpen] = useState(false);
  const [refOpen, setRefOpen] = useState(false);
  const [gamePickOpen, setGamePickOpen] = useState(false);
  const [renameSectionId, setRenameSectionId] = useState<string | null>(null);
  const [renameSectionTitle, setRenameSectionTitle] = useState('');

  const folder = folderId ? getFolder(folderId) : null;
  const folderName = folder
    ? isUnfiledOpeningFolder(folder)
      ? t('openings.toClassify')
      : folder.name
    : t('openings.folderMissing');

  const sectionTitle = useCallback(
    (kind: FolderSheetSectionKind, custom?: string) =>
      kind === 'custom' && custom?.trim()
        ? custom.trim()
        : t(folderSheetSectionMessageKey(kind)),
    [t],
  );

  const reload = useCallback(async () => {
    if (!folderId) return;
    await openingFolderSheetStore.ensureLoaded();
    setSheet(openingFolderSheetStore.getSheet(folderId));
  }, [folderId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!folderId) {
        setLoading(false);
        return;
      }
      setLoading(true);
      await openingFolderSheetStore.ensureLoaded();
      if (cancelled) return;
      let current = openingFolderSheetStore.getSheet(folderId);
      if (!current && (params.create === '1' || initialMode === 'edit')) {
        current = await openingFolderSheetStore.ensureSheet(folderId);
      }
      if (!cancelled) {
        setSheet(current);
        setTargetSectionId(current?.sections[0]?.id ?? null);
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [folderId, initialMode, params.create]);

  const knownFiles = useMemo(
    () => new Set(getAllFiles().map((file) => file.id)),
    [getAllFiles],
  );

  const openStudy = (block: FolderSheetBlock) => {
    if (!block.link?.fileId) return;
    if (!knownFiles.has(block.link.fileId) || block.link.sourceMissing) {
      presentAppDialog({
        title: t('openings.folderSheet'),
        message: t('openings.folderSheetLinkBroken'),
        variant: 'info',
        actions: [{ label: t('common.close'), onPress: () => {} }],
      });
      return;
    }
    const href = studyHrefForLink(block.link);
    if (!href) {
      presentAppDialog({
        title: t('openings.folderSheet'),
        message: t('openings.folderSheetStudyGameUnsupported'),
        variant: 'info',
        actions: [{ label: t('common.close'), onPress: () => {} }],
      });
      return;
    }
    router.push(href as Href);
  };

  const ensureEditable = async () => {
    if (!folderId) return null;
    const ensured = await openingFolderSheetStore.ensureSheet(folderId);
    setSheet(ensured);
    setTargetSectionId((prev) => prev ?? ensured.sections[0]?.id ?? null);
    return ensured;
  };

  const saveManualBlock = async () => {
    if (!folderId || !draftText.trim()) return;
    setBusy(true);
    try {
      const current = await ensureEditable();
      const sectionId = targetSectionId ?? current?.sections[0]?.id;
      if (!sectionId) return;
      if (editingBlockId) {
        await openingFolderSheetStore.updateBlock(folderId, editingBlockId, {
          text: draftText,
        });
      } else {
        await openingFolderSheetStore.addBlock(folderId, sectionId, {
          text: draftText,
          source: 'manual',
          dedupe: false,
        });
      }
      setDraftText('');
      setEditingBlockId(null);
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const startEditBlock = (block: FolderSheetBlock) => {
    setEditingBlockId(block.id);
    setDraftText(block.text);
    setMode('edit');
  };

  const deleteBlock = async (blockId: string) => {
    if (!folderId) return;
    await openingFolderSheetStore.removeBlock(folderId, blockId);
    await reload();
  };

  const deleteSection = async (sectionId: string) => {
    if (!folderId) return;
    await openingFolderSheetStore.removeSection(folderId, sectionId);
    await reload();
  };

  const addSection = async (kind: FolderSheetSectionKind) => {
    if (!folderId) return;
    setSectionPickerOpen(false);
    await ensureEditable();
    const title =
      kind === 'custom'
        ? await new Promise<string | null>((resolve) => {
            let value = '';
            presentAppDialog({
              title: t('openings.folderSheetCustomTitle'),
              message: t('openings.folderSheetMarkdownHint'),
              variant: 'info',
              onCancel: () => resolve(null),
              actions: [
                {
                  label: t('openings.folderSheetSave'),
                  onPress: () => resolve(value || t('openings.folderSheetSectionCustom')),
                },
                { label: t('common.cancel'), onPress: () => resolve(null) },
              ],
            });
            // Dialog cannot capture text; use empty custom title then rename in-place.
            resolve(t('openings.folderSheetSectionCustom'));
          })
        : undefined;
    const section = await openingFolderSheetStore.addSection(folderId, kind, title ?? undefined);
    setTargetSectionId(section.id);
    await reload();
  };

  const openTextImport = () => {
    setImportCandidates([]);
    setSelectedImport(new Set());
    setImportOpen(true);
  };

  const applyPastedText = (raw: string) => {
    const candidates = candidatesFromPlainText(raw, 'textImport');
    setImportCandidates(candidates);
    setSelectedImport(new Set(candidates.map((c) => c.id)));
  };

  const importFromFile = async () => {
    try {
      const picked = await pickTextFile();
      if (!picked) return;
      const candidates = candidatesFromPlainText(picked.text, 'fileImport', picked.name);
      setImportCandidates(candidates);
      setSelectedImport(new Set(candidates.map((c) => c.id)));
      setImportOpen(true);
    } catch (err) {
      presentAppDialog({
        title: t('openings.folderSheetImportFile'),
        message: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
        actions: [{ label: t('common.close'), onPress: () => {} }],
      });
    }
  };

  const openPgnExtract = async () => {
    if (!folderId) return;
    const subtree = getSubtreeFiles(folderId);
    const orientation = repertoireSideToOrientation(folder?.side);
    const candidates = collectFolderSheetPgnCandidates(subtree, {
      defaultOrientation: orientation,
    });
    setImportCandidates(candidates);
    setSelectedImport(new Set());
    setPgnExtractOpen(true);
  };

  const commitImport = async (fromPgn: boolean) => {
    if (!folderId) return;
    setBusy(true);
    try {
      const current = await ensureEditable();
      const sectionId = targetSectionId ?? current?.sections[0]?.id;
      if (!sectionId) return;
      const existing = sheetFingerprints(current!);
      const chosen = importCandidates.filter((c) => selectedImport.has(c.id));
      const { unique, duplicateOfSheet, duplicateInBatch } = dedupeImportCandidates(
        chosen,
        existing,
      );
      const result = await openingFolderSheetStore.addBlocks(
        folderId,
        sectionId,
        unique.map((c) => ({
          text: c.text,
          source: c.source,
          sourceLabel: c.sourceLabel,
          link: c.link,
          position: c.position,
          dedupe: true,
        })),
      );
      const skipped = result.skipped + duplicateOfSheet.length + duplicateInBatch.length;
      presentAppDialog({
        title: fromPgn
          ? t('openings.folderSheetExtractPgn')
          : t('openings.folderSheetImportText'),
        message: [
          t('openings.folderSheetAddedCount', { count: result.added }),
          skipped ? t('openings.folderSheetDedupeSkipped', { count: skipped }) : '',
        ]
          .filter(Boolean)
          .join('\n'),
        variant: 'info',
        actions: [{ label: t('common.close'), onPress: () => {} }],
      });
      setImportOpen(false);
      setPgnExtractOpen(false);
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const addModelPosition = async () => {
    if (!folderId) return;
    const candidate = candidateFromManualFen(
      fenDraft,
      fenNote,
      fenOrientBlack
        ? 'black'
        : repertoireSideToOrientation(folder?.side),
    );
    if (!candidate) {
      presentAppDialog({
        title: t('openings.folderSheetModelFen'),
        message: t('openings.folderSheetInvalidFen'),
        variant: 'destructive',
        actions: [{ label: t('common.close'), onPress: () => {} }],
      });
      return;
    }
    const current = await ensureEditable();
    const sectionId =
      targetSectionId ??
      current?.sections.find((s) => s.kind === 'keyPositions')?.id ??
      (await openingFolderSheetStore.addSection(folderId, 'keyPositions')).id;
    setTargetSectionId(sectionId);
    await openingFolderSheetStore.addBlock(folderId, sectionId, {
      text: candidate.text,
      source: 'manual',
      position: candidate.position,
      dedupe: false,
    });
    setFenDraft('');
    setFenNote('');
    setModelOpen(false);
    await reload();
  };

  const addReference = async () => {
    if (!folderId) return;
    if (!refUrl.trim() && !refCitation.trim()) return;
    const current = await ensureEditable();
    const sectionId =
      targetSectionId ??
      current?.sections.find((s) => s.kind === 'modelGames')?.id ??
      (await openingFolderSheetStore.addSection(folderId, 'modelGames')).id;
    setTargetSectionId(sectionId);
    const text = refCitation.trim() || refUrl.trim();
    await openingFolderSheetStore.addBlock(folderId, sectionId, {
      text,
      source: 'manual',
      reference: refUrl.trim()
        ? { kind: 'externalUrl', url: refUrl.trim(), citation: refCitation.trim() || undefined }
        : { kind: 'text', citation: refCitation.trim() },
      dedupe: false,
    });
    setRefUrl('');
    setRefCitation('');
    setRefOpen(false);
    await reload();
  };

  const exportSheet = async (asJson: boolean) => {
    if (!sheet) return;
    const body = asJson
      ? exportFolderSheetJson(sheet)
      : exportFolderSheetPlainText(sheet, folderName, sectionTitle);
    const filename = `${folderName.replace(/[^\w\-]+/g, '_') || 'fiche'}${asJson ? '.json' : '.md'}`;
    try {
      if (asJson) {
        await Share.share({ message: body, title: filename });
      } else {
        // Share markdown as text (no PGN extension rewrite).
        await Share.share({ message: body, title: filename });
      }
    } catch {
      await requestChessExport(filename, body, 'pgn');
    }
  };

  const deleteSheet = () => {
    if (!folderId) return;
    presentAppDialog({
      title: t('openings.folderSheetDelete'),
      message: t('openings.folderSheetEmptyHint'),
      variant: 'destructive',
      onCancel: () => {},
      actions: [
        {
          label: t('openings.folderSheetDelete'),
          variant: 'destructive',
          onPress: () => {
            void (async () => {
              await openingFolderSheetStore.deleteSheet(folderId);
              setSheet(null);
              if (router.canGoBack()) router.back();
            })();
          },
        },
        { label: t('common.cancel'), onPress: () => {} },
      ],
    });
  };

  const renderBlock = (block: FolderSheetBlock, editable: boolean) => {
    const broken =
      Boolean(block.link?.fileId) &&
      (block.link?.sourceMissing || !knownFiles.has(block.link!.fileId!));
    return (
      <View
        key={block.id}
        style={[styles.block, { borderColor: colors.border, backgroundColor: colors.secondary }]}
        testID={`folder-sheet-block-${block.id}`}
      >
        <FolderSheetMarkdown text={block.text} />
        {block.position ? (
          <FolderSheetPositionBoard position={block.position} size={200} />
        ) : null}
        {block.reference ? (
          <Text style={[styles.meta, { color: colors.mutedForeground }]}>
            {block.reference.kind === 'externalUrl'
              ? block.reference.url
              : block.reference.citation || block.reference.gameTitle || block.reference.fileName}
          </Text>
        ) : null}
        <Text style={[styles.meta, { color: colors.mutedForeground }]}>
          {t(folderSheetSourceMessageKey(block.source))}
          {block.sourceLabel ? ` · ${block.sourceLabel}` : ''}
          {block.link?.sanPath?.length ? ` · ${block.link.sanPath.join(' ')}` : ''}
        </Text>
        {broken ? (
          <Text style={[styles.meta, { color: colors.destructive }]}>
            {t('openings.folderSheetLinkBroken')}
          </Text>
        ) : null}
        <View style={styles.blockActions}>
          {block.link?.fileId ? (
            <Pressable
              onPress={() => openStudy(block)}
              style={styles.chip}
              testID={`folder-sheet-open-study-${block.id}`}
            >
              <Ionicons name="eye-outline" size={16} color={colors.primary} />
              <Text style={{ color: colors.primary, fontSize: 12 }}>
                {t('openings.folderSheetOpenStudy')}
              </Text>
            </Pressable>
          ) : null}
          {editable ? (
            <>
              <Pressable
                onPress={() => {
                  const sec = sheet?.sections.find((s) => s.blockIds.includes(block.id));
                  if (!sec || !folderId) return;
                  const idx = sec.blockIds.indexOf(block.id);
                  if (idx > 0)
                    void openingFolderSheetStore
                      .reorderBlocks(folderId, sec.id, idx, idx - 1)
                      .then(reload);
                }}
                style={styles.chip}
                accessibilityLabel={t('openings.folderSheetReorderUp')}
              >
                <Ionicons name="chevron-up" size={16} color={colors.mutedForeground} />
              </Pressable>
              <Pressable
                onPress={() => {
                  const sec = sheet?.sections.find((s) => s.blockIds.includes(block.id));
                  if (!sec || !folderId) return;
                  const idx = sec.blockIds.indexOf(block.id);
                  if (idx >= 0 && idx < sec.blockIds.length - 1)
                    void openingFolderSheetStore
                      .reorderBlocks(folderId, sec.id, idx, idx + 1)
                      .then(reload);
                }}
                style={styles.chip}
                accessibilityLabel={t('openings.folderSheetReorderDown')}
              >
                <Ionicons name="chevron-down" size={16} color={colors.mutedForeground} />
              </Pressable>
              {block.position ? (
                <Pressable
                  onPress={() => {
                    if (!folderId || !block.position) return;
                    const next =
                      block.position.orientation === 'black' ? 'white' : 'black';
                    void openingFolderSheetStore
                      .updateBlock(folderId, block.id, {
                        position: { ...block.position, orientation: next },
                      })
                      .then(reload);
                  }}
                  style={styles.chip}
                  accessibilityLabel={t('openings.folderSheetFlipOrientation')}
                >
                  <Ionicons name="swap-vertical-outline" size={16} color={colors.primary} />
                </Pressable>
              ) : null}
              <Pressable onPress={() => startEditBlock(block)} style={styles.chip}>
                <Ionicons name="pencil-outline" size={16} color={colors.mutedForeground} />
              </Pressable>
              <Pressable onPress={() => void deleteBlock(block.id)} style={styles.chip}>
                <Ionicons name="trash-outline" size={16} color={colors.destructive} />
              </Pressable>
            </>
          ) : null}
        </View>
      </View>
    );
  };

  const renderSection = (section: FolderSheetSection, editable: boolean) => {
    const blocks = section.blockIds
      .map((id) => sheet?.blocks[id])
      .filter((b): b is FolderSheetBlock => Boolean(b));
    if (!editable && !blocks.length) return null;
    return (
      <View key={section.id} style={styles.section} testID={`folder-sheet-section-${section.id}`}>
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
            {sectionTitle(section.kind, section.title)}
          </Text>
          {editable ? (
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Pressable
                onPress={() => {
                  const idx = (sheet?.sections ?? []).findIndex((s) => s.id === section.id);
                  if (idx > 0) void openingFolderSheetStore.reorderSections(folderId!, idx, idx - 1).then(reload);
                }}
                hitSlop={8}
                style={styles.chip}
                accessibilityLabel={t('openings.folderSheetReorderUp')}
              >
                <Ionicons name="chevron-up" size={18} color={colors.mutedForeground} />
              </Pressable>
              <Pressable
                onPress={() => {
                  const idx = (sheet?.sections ?? []).findIndex((s) => s.id === section.id);
                  if (idx >= 0 && sheet && idx < sheet.sections.length - 1)
                    void openingFolderSheetStore.reorderSections(folderId!, idx, idx + 1).then(reload);
                }}
                hitSlop={8}
                style={styles.chip}
                accessibilityLabel={t('openings.folderSheetReorderDown')}
              >
                <Ionicons name="chevron-down" size={18} color={colors.mutedForeground} />
              </Pressable>
              <Pressable
                onPress={() => {
                  setRenameSectionId(section.id);
                  setRenameSectionTitle(section.title ?? sectionTitle(section.kind, section.title));
                }}
                hitSlop={8}
                style={styles.chip}
                accessibilityLabel={t('openings.folderSheetRenameSection')}
              >
                <Ionicons name="text-outline" size={18} color={colors.mutedForeground} />
              </Pressable>
              <Pressable onPress={() => void deleteSection(section.id)} hitSlop={8}>
                <Ionicons name="trash-outline" size={18} color={colors.destructive} />
              </Pressable>
            </View>
          ) : null}
        </View>
        {editable ? (
          <Pressable
            onPress={() => setTargetSectionId(section.id)}
            style={[
              styles.targetChip,
              {
                borderColor:
                  targetSectionId === section.id ? colors.primary : colors.border,
              },
            ]}
          >
            <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
              {t('openings.folderSheetTargetSection')}
              {targetSectionId === section.id ? ' ✓' : ''}
            </Text>
          </Pressable>
        ) : null}
        {blocks.map((b) => renderBlock(b, editable))}
      </View>
    );
  };

  if (!folderId) {
    return (
      <View style={[styles.root, { backgroundColor: colors.background, paddingTop: contentTop }]}>
        <ScreenHeader onBack={() => router.back()} title={t('openings.folderSheet')} />
        <Text style={{ color: colors.destructive, padding: 16 }}>{t('openings.folderIdMissing')}</Text>
      </View>
    );
  }

  const viewSections = sheet ? visibleFolderSheetSections(sheet) : [];
  const editSections = sheet?.sections ?? [];

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={{ paddingTop: contentTop, flex: 1, paddingBottom: contentBottom }}>
        <ScreenHeader
          onBack={() => {
            if (router.canGoBack()) router.back();
            else router.replace(`/openings/${encodeURIComponent(folderId)}` as Href);
          }}
          title={t('openings.folderSheet')}
        />
        <Text style={[styles.folderName, { color: colors.foreground }]} numberOfLines={2}>
          {folderName}
        </Text>

        {!ready || loading ? (
          <View style={styles.centered}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : (
          <ScrollView
            contentContainerStyle={styles.scroll}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.toolbar}>
              {mode === 'view' ? (
                <Pressable
                  onPress={() => {
                    void ensureEditable().then(() => setMode('edit'));
                  }}
                  style={[styles.toolBtn, { backgroundColor: colors.primary }]}
                  testID="folder-sheet-edit"
                >
                  <Text style={{ color: colors.primaryForeground, fontFamily: DesignTokens.typography.weightSemiBold }}>
                    {t('openings.folderSheetEdit')}
                  </Text>
                </Pressable>
              ) : (
                <Pressable
                  onPress={() => setMode('view')}
                  style={[styles.toolBtn, { borderColor: colors.border, borderWidth: 1 }]}
                  testID="folder-sheet-view"
                >
                  <Text style={{ color: colors.foreground }}>{t('openings.folderSheetView')}</Text>
                </Pressable>
              )}
              {sheetHasContent(sheet) ? (
                <>
                  <Pressable onPress={() => void exportSheet(false)} style={styles.iconTool}>
                    <Ionicons name="share-outline" size={20} color={colors.primary} />
                  </Pressable>
                  <Pressable onPress={() => void exportSheet(true)} style={styles.iconTool}>
                    <Ionicons name="code-download-outline" size={20} color={colors.primary} />
                  </Pressable>
                </>
              ) : null}
              {mode === 'edit' ? (
                <Pressable onPress={deleteSheet} style={styles.iconTool} testID="folder-sheet-delete">
                  <Ionicons name="trash-outline" size={20} color={colors.destructive} />
                </Pressable>
              ) : null}
            </View>

            {mode === 'view' ? (
              viewSections.length === 0 ? (
                <View style={styles.empty}>
                  <Text style={[styles.emptyTitle, { color: colors.foreground }]}>
                    {t('openings.folderSheetEmpty')}
                  </Text>
                  <Text style={[styles.meta, { color: colors.mutedForeground }]}>
                    {t('openings.folderSheetEmptyHint')}
                  </Text>
                  <Pressable
                    onPress={() => {
                      void ensureEditable().then(() => setMode('edit'));
                    }}
                    style={[styles.toolBtn, { backgroundColor: colors.primary, marginTop: 12 }]}
                  >
                    <Text style={{ color: colors.primaryForeground }}>
                      {t('openings.folderSheetCreate')}
                    </Text>
                  </Pressable>
                </View>
              ) : (
                viewSections.map((sec) => renderSection(sec, false))
              )
            ) : (
              <>
                <Text style={[styles.meta, { color: colors.mutedForeground }]}>
                  {t('openings.folderSheetMarkdownHint')}
                </Text>
                <View style={styles.editTools}>
                  <Pressable
                    onPress={() => setSectionPickerOpen(true)}
                    style={[styles.chipBtn, { borderColor: colors.border }]}
                  >
                    <Text style={{ color: colors.foreground, fontSize: 13 }}>
                      {t('openings.folderSheetAddSection')}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={openTextImport}
                    style={[styles.chipBtn, { borderColor: colors.border }]}
                  >
                    <Text style={{ color: colors.foreground, fontSize: 13 }}>
                      {t('openings.folderSheetImportText')}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void importFromFile()}
                    style={[styles.chipBtn, { borderColor: colors.border }]}
                  >
                    <Text style={{ color: colors.foreground, fontSize: 13 }}>
                      {t('openings.folderSheetImportFile')}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void openPgnExtract()}
                    style={[styles.chipBtn, { borderColor: colors.border }]}
                    testID="folder-sheet-extract-pgn"
                  >
                    <Text style={{ color: colors.foreground, fontSize: 13 }}>
                      {t('openings.folderSheetExtractPgn')}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setModelOpen(true)}
                    style={[styles.chipBtn, { borderColor: colors.border }]}
                  >
                    <Text style={{ color: colors.foreground, fontSize: 13 }}>
                      {t('openings.folderSheetAddModel')}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setRefOpen(true)}
                    style={[styles.chipBtn, { borderColor: colors.border }]}
                  >
                    <Text style={{ color: colors.foreground, fontSize: 13 }}>
                      {t('openings.folderSheetAddReference')}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setGamePickOpen(true)}
                    style={[styles.chipBtn, { borderColor: colors.border }]}
                    testID="folder-sheet-pick-game"
                  >
                    <Text style={{ color: colors.foreground, fontSize: 13 }}>
                      {t('openings.folderSheetPickGame')}
                    </Text>
                  </Pressable>
                </View>

                <TextInput
                  value={draftText}
                  onChangeText={setDraftText}
                  placeholder={t('openings.folderSheetAddBlock')}
                  placeholderTextColor={colors.mutedForeground}
                  multiline
                  style={[
                    styles.input,
                    {
                      color: colors.foreground,
                      borderColor: colors.border,
                      backgroundColor: colors.card,
                    },
                  ]}
                  testID="folder-sheet-draft"
                />
                <Pressable
                  onPress={() => void saveManualBlock()}
                  disabled={busy || !draftText.trim()}
                  style={[
                    styles.toolBtn,
                    {
                      backgroundColor: colors.primary,
                      opacity: busy || !draftText.trim() ? 0.5 : 1,
                    },
                  ]}
                  testID="folder-sheet-save-block"
                >
                  <Text style={{ color: colors.primaryForeground }}>
                    {editingBlockId
                      ? t('openings.folderSheetSave')
                      : t('openings.folderSheetAddBlock')}
                  </Text>
                </Pressable>

                {editSections.map((sec) => renderSection(sec, true))}
              </>
            )}
          </ScrollView>
        )}
      </View>

      {/* Section picker */}
      <Modal visible={sectionPickerOpen} transparent animationType="fade" onRequestClose={() => setSectionPickerOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setSectionPickerOpen(false)}>
          <View style={[styles.modalCard, { backgroundColor: colors.card }]}>
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
              {t('openings.folderSheetAddSection')}
            </Text>
            <ScrollView style={{ maxHeight: 360 }}>
              {FOLDER_SHEET_ADDABLE_KINDS.map((kind) => (
                <Pressable
                  key={kind}
                  onPress={() => void addSection(kind)}
                  style={styles.modalRow}
                >
                  <Text style={{ color: colors.foreground }}>
                    {t(folderSheetSectionMessageKey(kind))}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>

      {/* Text import */}
      <Modal visible={importOpen} transparent animationType="slide" onRequestClose={() => setImportOpen(false)}>
        <View style={[styles.modalFull, { backgroundColor: colors.background, paddingTop: contentTop }]}>
          <ScreenHeader onBack={() => setImportOpen(false)} title={t('openings.folderSheetImportText')} />
          <Text style={[styles.meta, { color: colors.mutedForeground, paddingHorizontal: 14 }]}>
            {t('openings.folderSheetPasteHint')}
          </Text>
          {!importCandidates.length ? (
            <TextInput
              multiline
              style={[
                styles.input,
                {
                  margin: 14,
                  minHeight: 160,
                  color: colors.foreground,
                  borderColor: colors.border,
                  backgroundColor: colors.card,
                },
              ]}
              placeholder={t('openings.folderSheetPasteHint')}
              placeholderTextColor={colors.mutedForeground}
              onChangeText={applyPastedText}
              testID="folder-sheet-paste"
            />
          ) : (
            <ScrollView contentContainerStyle={{ padding: 14, gap: 8 }}>
              <Text style={{ color: colors.foreground, fontFamily: DesignTokens.typography.weightSemiBold }}>
                {t('openings.folderSheetPreview')}
              </Text>
              {importCandidates.map((c) => {
                const on = selectedImport.has(c.id);
                return (
                  <Pressable
                    key={c.id}
                    onPress={() =>
                      setSelectedImport((prev) => {
                        const next = new Set(prev);
                        if (next.has(c.id)) next.delete(c.id);
                        else next.add(c.id);
                        return next;
                      })
                    }
                    style={[
                      styles.block,
                      {
                        borderColor: on ? colors.primary : colors.border,
                        backgroundColor: colors.secondary,
                      },
                    ]}
                  >
                    <Text style={{ color: colors.foreground }}>{c.text}</Text>
                  </Pressable>
                );
              })}
              <Pressable
                onPress={() => void commitImport(false)}
                style={[styles.toolBtn, { backgroundColor: colors.primary }]}
              >
                <Text style={{ color: colors.primaryForeground }}>
                  {t('openings.folderSheetAddSelected')}
                </Text>
              </Pressable>
            </ScrollView>
          )}
        </View>
      </Modal>

      {/* PGN extract */}
      <Modal visible={pgnExtractOpen} transparent animationType="slide" onRequestClose={() => setPgnExtractOpen(false)}>
        <View style={[styles.modalFull, { backgroundColor: colors.background, paddingTop: contentTop }]}>
          <ScreenHeader onBack={() => setPgnExtractOpen(false)} title={t('openings.folderSheetExtractPgn')} />
          {importCandidates.length === 0 ? (
            <Text style={[styles.meta, { color: colors.mutedForeground, padding: 16 }]}>
              {t('openings.folderSheetNoPgnComments')}
            </Text>
          ) : (
            <ScrollView contentContainerStyle={{ padding: 14, gap: 8, paddingBottom: 40 }}>
              <View style={styles.toolbar}>
                <Pressable
                  onPress={() => setSelectedImport(new Set(importCandidates.map((c) => c.id)))}
                >
                  <Text style={{ color: colors.primary }}>{t('openings.folderSheetSelectAll')}</Text>
                </Pressable>
                <Pressable onPress={() => setSelectedImport(new Set())}>
                  <Text style={{ color: colors.mutedForeground }}>
                    {t('openings.folderSheetSelectNone')}
                  </Text>
                </Pressable>
              </View>
              {importCandidates.map((c) => {
                const on = selectedImport.has(c.id);
                return (
                  <Pressable
                    key={c.id}
                    onPress={() =>
                      setSelectedImport((prev) => {
                        const next = new Set(prev);
                        if (next.has(c.id)) next.delete(c.id);
                        else next.add(c.id);
                        return next;
                      })
                    }
                    style={[
                      styles.block,
                      {
                        borderColor: on ? colors.primary : colors.border,
                        backgroundColor: colors.secondary,
                      },
                    ]}
                    testID={`folder-sheet-pgn-candidate-${c.id}`}
                  >
                    <Text style={[styles.meta, { color: colors.mutedForeground }]}>
                      {c.previewContext}
                    </Text>
                    <Text style={{ color: colors.foreground }}>{c.text}</Text>
                    {c.position ? <FolderSheetPositionBoard position={c.position} size={160} /> : null}
                    {c.link?.fileId && studyHrefForLink(c.link) ? (
                      <Pressable
                        onPress={() => {
                          const href = studyHrefForLink(c.link);
                          if (href) router.push(href as Href);
                        }}
                        style={styles.chip}
                      >
                        <Ionicons name="eye-outline" size={16} color={colors.primary} />
                        <Text style={{ color: colors.primary, fontSize: 12 }}>
                          {t('openings.folderSheetOpenStudy')}
                        </Text>
                      </Pressable>
                    ) : null}
                  </Pressable>
                );
              })}
              <Pressable
                onPress={() => void commitImport(true)}
                disabled={!selectedImport.size || busy}
                style={[
                  styles.toolBtn,
                  {
                    backgroundColor: colors.primary,
                    opacity: !selectedImport.size || busy ? 0.5 : 1,
                  },
                ]}
                testID="folder-sheet-commit-pgn"
              >
                <Text style={{ color: colors.primaryForeground }}>
                  {t('openings.folderSheetAddSelected')}
                </Text>
              </Pressable>
            </ScrollView>
          )}
        </View>
      </Modal>

      {/* Model FEN */}
      <Modal visible={modelOpen} transparent animationType="fade" onRequestClose={() => setModelOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setModelOpen(false)}>
          <Pressable
            style={[styles.modalCard, { backgroundColor: colors.card }]}
            onPress={(e) => e.stopPropagation()}
          >
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
              {t('openings.folderSheetAddModel')}
            </Text>
            <Text style={[styles.meta, { color: colors.mutedForeground }]}>
              {t('openings.folderSheetModelFenHint')}
            </Text>
            <TextInput
              value={fenDraft}
              onChangeText={setFenDraft}
              placeholder={t('openings.folderSheetModelFen')}
              placeholderTextColor={colors.mutedForeground}
              style={[
                styles.input,
                { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.secondary },
              ]}
              testID="folder-sheet-fen"
            />
            <TextInput
              value={fenNote}
              onChangeText={setFenNote}
              placeholder={t('openings.folderSheetModelNote')}
              placeholderTextColor={colors.mutedForeground}
              style={[
                styles.input,
                { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.secondary },
              ]}
            />
            <Pressable onPress={() => setFenOrientBlack((v) => !v)} style={styles.chip}>
              <Text style={{ color: colors.foreground }}>
                {fenOrientBlack
                  ? t('openings.folderSheetOrientationBlack')
                  : t('openings.folderSheetOrientationWhite')}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void addModelPosition()}
              style={[styles.toolBtn, { backgroundColor: colors.primary }]}
            >
              <Text style={{ color: colors.primaryForeground }}>
                {t('openings.folderSheetAddModel')}
              </Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Reference */}
      <Modal visible={refOpen} transparent animationType="fade" onRequestClose={() => setRefOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setRefOpen(false)}>
          <Pressable
            style={[styles.modalCard, { backgroundColor: colors.card }]}
            onPress={(e) => e.stopPropagation()}
          >
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
              {t('openings.folderSheetAddReference')}
            </Text>
            <TextInput
              value={refUrl}
              onChangeText={setRefUrl}
              placeholder={t('openings.folderSheetRefUrl')}
              placeholderTextColor={colors.mutedForeground}
              autoCapitalize="none"
              style={[
                styles.input,
                { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.secondary },
              ]}
            />
            <TextInput
              value={refCitation}
              onChangeText={setRefCitation}
              placeholder={t('openings.folderSheetRefCitation')}
              placeholderTextColor={colors.mutedForeground}
              style={[
                styles.input,
                { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.secondary },
              ]}
            />
            <Pressable
              onPress={() => void addReference()}
              style={[styles.toolBtn, { backgroundColor: colors.primary }]}
            >
              <Text style={{ color: colors.primaryForeground }}>
                {t('openings.folderSheetSave')}
              </Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      <FolderSheetGamePickModal
        visible={gamePickOpen}
        onClose={() => setGamePickOpen(false)}
        onPick={(game) => {
          void (async () => {
            if (!folderId) return;
            const current = await ensureEditable();
            const sectionId =
              targetSectionId ??
              current?.sections.find((s) => s.kind === 'modelGames')?.id ??
              (await openingFolderSheetStore.addSection(folderId, 'modelGames')).id;
            setTargetSectionId(sectionId);
            const title =
              game.displayName ||
              [game.headers.white, game.headers.black].filter(Boolean).join(' – ') ||
              game.id;
            await openingFolderSheetStore.addBlock(folderId, sectionId, {
              text: title,
              source: 'manual',
              reference: {
                kind: 'gameLibrary',
                gameId: game.id,
                gameTitle: title,
              },
              dedupe: false,
            });
            setGamePickOpen(false);
            await reload();
          })();
        }}
      />

      <Modal
        visible={renameSectionId != null}
        transparent
        animationType="fade"
        onRequestClose={() => setRenameSectionId(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setRenameSectionId(null)}>
          <Pressable
            style={[styles.modalCard, { backgroundColor: colors.card }]}
            onPress={(e) => e.stopPropagation()}
          >
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
              {t('openings.folderSheetRenameSection')}
            </Text>
            <TextInput
              value={renameSectionTitle}
              onChangeText={setRenameSectionTitle}
              style={[
                styles.input,
                {
                  minHeight: 48,
                  color: colors.foreground,
                  borderColor: colors.border,
                  backgroundColor: colors.secondary,
                },
              ]}
              testID="folder-sheet-rename-section"
            />
            <Pressable
              onPress={() => {
                void (async () => {
                  if (!folderId || !renameSectionId) return;
                  await openingFolderSheetStore.renameSection(
                    folderId,
                    renameSectionId,
                    renameSectionTitle,
                  );
                  setRenameSectionId(null);
                  await reload();
                })();
              }}
              style={[styles.toolBtn, { backgroundColor: colors.primary }]}
            >
              <Text style={{ color: colors.primaryForeground }}>
                {t('openings.folderSheetSave')}
              </Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  folderName: {
    fontSize: 20,
    lineHeight: 26,
    fontFamily: DesignTokens.typography.weightBold,
    paddingHorizontal: 14,
    marginBottom: 8,
  },
  scroll: { paddingHorizontal: 14, gap: 14, paddingBottom: 28 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  toolBtn: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
  },
  iconTool: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  editTools: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chipBtn: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    minHeight: 96,
    textAlignVertical: 'top',
    fontSize: 14,
    fontFamily: DesignTokens.typography.weightRegular,
  },
  section: { gap: 8 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 16,
    lineHeight: 22,
    fontFamily: DesignTokens.typography.weightSemiBold,
    flex: 1,
  },
  targetChip: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  block: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  blockActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4 },
  meta: {
    fontSize: 12,
    lineHeight: 16,
    fontFamily: DesignTokens.typography.weightRegular,
  },
  empty: { paddingVertical: 24, gap: 8 },
  emptyTitle: {
    fontSize: 16,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    borderRadius: 16,
    padding: 16,
    gap: 10,
  },
  modalRow: { paddingVertical: 12 },
  modalFull: { flex: 1 },
});
