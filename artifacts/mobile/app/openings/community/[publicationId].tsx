/**
 * Lot 11 — publication detail + read-only explore + download / partial update / report.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useColors } from '@/hooks/useColors';
import { useCloudAccount } from '@/hooks/useCloudAccount';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import { presentAppDialog } from '@/lib/ui/appDialogStore';
import { confirmAction } from '@/lib/openings/confirmAction';
import { repertoireService } from '@/lib/repertoire';
import {
  buildPublicationFingerprints,
  comparePublicationContent,
  downloadCommunityRepertoire,
  getCommunityRemote,
  getDownloadProvenance,
  hasUpdateAvailable,
  type CommunityContentDiffItem,
  type CommunityPublication,
} from '@/lib/communityRepertoires';
import { defaultKeyValueStorage } from '@/lib/storage/AsyncKeyValueStorage';

function folderDepth(
  folders: CommunityPublication['content']['folders'],
  id: string,
): number {
  const byId = new Map(folders.map((f) => [f.id, f]));
  let depth = 0;
  let cur = byId.get(id);
  let guard = 0;
  while (cur?.parentId && guard++ < 64) {
    depth += 1;
    cur = byId.get(cur.parentId);
  }
  return depth;
}

export default function CommunityPublicationDetailScreen() {
  const { publicationId } = useLocalSearchParams<{ publicationId?: string }>();
  const { t } = useTranslation();
  const colors = useColors();
  const insets = useAppSafeInsets();
  const router = useRouter();
  const cloud = useCloudAccount();

  const [pub, setPub] = useState<CommunityPublication | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [updateBanner, setUpdateBanner] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [diffItems, setDiffItems] = useState<CommunityContentDiffItem[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showReport, setShowReport] = useState(false);
  const [reportReason, setReportReason] = useState('');

  const load = useCallback(async () => {
    if (!publicationId) return;
    setLoading(true);
    setError(null);
    try {
      const remote = getCommunityRemote();
      const next = await remote.getPublication(publicationId);
      setPub(next);
      if (next) {
        const prov = await getDownloadProvenance(next.id, defaultKeyValueStorage);
        const fingerprints = await buildPublicationFingerprints(next.content);
        setUpdateBanner(hasUpdateAvailable(prov, next.version, fingerprints));
        const diff = await comparePublicationContent({
          publication: next,
          provenance: prov,
        });
        setDiffItems(diff.items);
        const initial = new Set(
          diff.items
            .filter((i) => i.kind === 'new' || i.kind === 'modified' || !prov)
            .filter((i) => i.kind !== 'removed')
            .map((i) => i.contentId),
        );
        // First download: select everything importable.
        if (!prov) {
          setSelected(
            new Set(
              diff.items.filter((i) => i.kind !== 'removed').map((i) => i.contentId),
            ),
          );
        } else {
          setSelected(initial);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [publicationId]);

  useEffect(() => {
    void load();
  }, [load]);

  const orderedFolders = useMemo(() => {
    if (!pub) return [];
    return [...pub.content.folders].sort((a, b) => {
      const da = folderDepth(pub.content.folders, a.id);
      const db = folderDepth(pub.content.folders, b.id);
      if (da !== db) return da - db;
      return (a.sortIndex ?? 0) - (b.sortIndex ?? 0);
    });
  }, [pub]);

  const toggle = (contentId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(contentId)) next.delete(contentId);
      else next.add(contentId);
      return next;
    });
  };

  const onDownload = async () => {
    if (!pub || busy) return;
    setBusy(true);
    try {
      const result = await downloadCommunityRepertoire({
        userId: cloud.user?.id ?? null,
        publicationId: pub.id,
        remote: getCommunityRemote(),
        publication: pub,
        storage: defaultKeyValueStorage,
        selectedContentIds: [...selected],
      });
      if (!result.ok) {
        presentAppDialog({
          title: t('community.downloadFailed'),
          message: result.detail ?? result.reason,
          variant: 'info',
          actions: [{ label: t('common.close'), onPress: () => {} }],
        });
        return;
      }
      await repertoireService.ensureLoaded();
      presentAppDialog({
        title: t('community.downloadSuccess'),
        message: result.pendingCountRetry
          ? t('community.downloadSuccessPendingCount')
          : t('community.downloadSuccessBody'),
        variant: 'info',
        actions: [
          {
            label: t('community.openLocal'),
            onPress: () =>
              router.push(`/openings/${result.localRootFolderId}` as Href),
          },
          { label: t('common.close'), onPress: () => {} },
        ],
      });
      await load();
    } finally {
      setBusy(false);
    }
  };

  const onReport = () => {
    if (!pub || !cloud.user || !reportReason.trim()) return;
    confirmAction(
      t('community.reportTitle'),
      t('community.reportConfirm'),
      () => {
        void (async () => {
          try {
            await getCommunityRemote().reportPublication(
              cloud.user!.id,
              pub.id,
              reportReason.trim(),
            );
            setShowReport(false);
            setReportReason('');
            presentAppDialog({
              title: t('community.reportSent'),
              message: t('community.reportSentBody'),
              variant: 'info',
              actions: [{ label: t('common.close'), onPress: () => {} }],
            });
          } catch (e) {
            presentAppDialog({
              title: t('community.reportFailed'),
              message: e instanceof Error ? e.message : String(e),
              variant: 'info',
              actions: [{ label: t('common.close'), onPress: () => {} }],
            });
          }
        })();
      },
      { confirmLabel: t('community.reportSubmit') },
    );
  };

  const diffLabel = (kind: CommunityContentDiffItem['kind']) => {
    switch (kind) {
      case 'new':
        return t('community.diffNew');
      case 'modified':
        return t('community.diffModified');
      case 'unchanged':
        return t('community.diffUnchanged');
      case 'removed':
        return t('community.diffRemoved');
    }
  };

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: colors.background,
          paddingTop: insets.contentTop,
          paddingBottom: insets.contentBottom,
        },
      ]}
      testID="community-detail-root"
    >
      <ScreenHeader backTestID="community-detail-back" />
      {loading ? (
        <ActivityIndicator color={colors.primary} />
      ) : error || !pub ? (
        <Text style={{ color: colors.destructive }} testID="community-detail-error">
          {error ?? t('community.missing')}
        </Text>
      ) : (
        <ScrollView contentContainerStyle={styles.body}>
          {updateBanner ? (
            <View
              style={[styles.banner, { borderColor: colors.primary }]}
              testID="community-update-banner"
            >
              <Text style={{ color: colors.primary, fontWeight: '700' }}>
                {t('community.updatedSinceDownload')}
              </Text>
              <Text style={{ color: colors.mutedForeground, marginTop: 4, fontSize: 13 }}>
                {t('community.updatedSinceDownloadHint')}
              </Text>
            </View>
          ) : null}
          <Text style={[styles.title, { color: colors.foreground }]}>{pub.title}</Text>
          <Text style={{ color: colors.mutedForeground }}>
            {t('community.byAuthorSide', {
              author: pub.publicAuthorName,
              side:
                pub.side === 'white'
                  ? t('community.sideWhite')
                  : t('community.sideBlack'),
            })}
          </Text>
          <Text style={{ color: colors.mutedForeground, marginTop: 10 }}>
            {pub.description}
          </Text>
          <Text style={{ color: colors.mutedForeground, marginTop: 12 }}>
            {t('community.inventory', {
              lines: pub.lineCount,
              files: pub.fileCount,
              sheets: pub.sheetCount,
              downloads: pub.downloadCount,
              version: pub.version,
            })}
          </Text>
          <Text style={{ color: colors.mutedForeground, fontSize: 12, marginTop: 4 }}>
            {t('community.metaUpdated', {
              date: (pub.updatedAtIso || '').slice(0, 10),
              version: pub.version,
            })}
            {pub.hasPgnComments && typeof pub.commentCoverage === 'number'
              ? ` · ${t('community.commentCoverage', {
                  pct: Math.round(pub.commentCoverage * 100),
                })}`
              : ''}
          </Text>

          <Text style={[styles.section, { color: colors.foreground }]}>
            {t('community.treePreview')}
          </Text>
          {orderedFolders.map((folder) => {
            const depth = folderDepth(pub.content.folders, folder.id);
            return (
              <View
                key={folder.id}
                style={[styles.treeRow, { marginLeft: depth * 14 }]}
                testID={`community-folder-${folder.id}`}
              >
                <Text style={{ color: colors.foreground, fontWeight: '600' }}>
                  {folder.name}
                </Text>
                {pub.content.files
                  .filter((f) => f.folderId === folder.id)
                  .map((file) => (
                    <Pressable
                      key={file.id}
                      testID={`community-preview-file-${file.id}`}
                      onPress={() =>
                        router.push(
                          `/openings/community/preview?publicationId=${pub.id}&fileId=${file.id}` as Href,
                        )
                      }
                      style={{ marginTop: 6, marginLeft: 12 }}
                    >
                      <Text style={{ color: colors.primary }}>
                        {file.displayName ?? file.filename}
                      </Text>
                    </Pressable>
                  ))}
                {pub.content.sheets
                  .filter((s) => s.folderId === folder.id)
                  .map((sheet) => (
                    <Pressable
                      key={`sheet-${sheet.folderId}`}
                      testID={`community-preview-sheet-${sheet.folderId}`}
                      onPress={() =>
                        router.push(
                          `/openings/community/preview?publicationId=${pub.id}&sheetFolderId=${sheet.folderId}` as Href,
                        )
                      }
                      style={{ marginTop: 6, marginLeft: 12 }}
                    >
                      <Text style={{ color: colors.primary }}>
                        {t('community.sheetForFolder', { folderId: folder.name })}
                      </Text>
                    </Pressable>
                  ))}
              </View>
            );
          })}

          <Text style={[styles.section, { color: colors.foreground }]}>
            {t('community.selectItems')}
          </Text>
          <Text style={{ color: colors.mutedForeground, fontSize: 12, marginBottom: 6 }}>
            {t('community.selectItemsHint')}
          </Text>
          {diffItems
            .filter((item) => item.kind !== 'removed' && item.entity !== 'folder')
            .map((item) => {
              const checked = selected.has(item.contentId);
              return (
                <Pressable
                  key={item.contentId}
                  testID={`community-diff-${item.contentId}`}
                  onPress={() => toggle(item.contentId)}
                  style={[
                    styles.diffRow,
                    { borderColor: colors.border, backgroundColor: colors.card },
                  ]}
                >
                  <Text style={{ color: colors.foreground, flex: 1 }}>
                    {checked ? '☑' : '☐'} {item.label}
                  </Text>
                  <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                    {diffLabel(item.kind)}
                  </Text>
                </Pressable>
              );
            })}
          {diffItems.some((i) => i.kind === 'removed') ? (
            <Text style={{ color: colors.mutedForeground, marginTop: 8, fontSize: 12 }}>
              {t('community.removedItemsNote', {
                count: diffItems.filter((i) => i.kind === 'removed').length,
              })}
            </Text>
          ) : null}

          <Pressable
            testID="community-download"
            disabled={busy || !cloud.user || selected.size === 0}
            onPress={() => void onDownload()}
            style={[
              styles.cta,
              {
                backgroundColor: colors.primary,
                opacity: busy || !cloud.user || selected.size === 0 ? 0.5 : 1,
              },
            ]}
          >
            <Text style={{ color: colors.primaryForeground, fontWeight: '700' }}>
              {cloud.user
                ? updateBanner
                  ? t('community.downloadSelected')
                  : t('community.download')
                : t('community.signInToDownload')}
            </Text>
          </Pressable>
          <Text style={{ color: colors.mutedForeground, fontSize: 12, marginTop: 8 }}>
            {t('community.downloadHint')}
          </Text>

          <Pressable
            testID="community-report-toggle"
            onPress={() => setShowReport((v) => !v)}
            style={{ marginTop: 20 }}
          >
            <Text style={{ color: colors.destructive }}>{t('community.reportTitle')}</Text>
          </Pressable>
          {showReport ? (
            <View style={{ marginTop: 8, gap: 8 }} testID="community-report-form">
              <TextInput
                testID="community-report-reason"
                value={reportReason}
                onChangeText={setReportReason}
                placeholder={t('community.reportReasonPlaceholder')}
                placeholderTextColor={colors.mutedForeground}
                style={[
                  styles.reportInput,
                  { color: colors.foreground, borderColor: colors.border },
                ]}
                multiline
              />
              <Pressable
                testID="community-report-submit"
                disabled={!cloud.user || !reportReason.trim()}
                onPress={onReport}
                style={[
                  styles.cta,
                  {
                    backgroundColor: colors.destructive,
                    opacity: !cloud.user || !reportReason.trim() ? 0.5 : 1,
                  },
                ]}
              >
                <Text style={{ color: colors.primaryForeground, fontWeight: '700' }}>
                  {t('community.reportSubmit')}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingHorizontal: DesignTokens.spacing.xl - 2,
  },
  body: { paddingBottom: 32, gap: 4 },
  title: {
    fontSize: 24,
    fontFamily: DesignTokens.typography.weightBold,
    marginTop: 4,
  },
  section: {
    marginTop: 18,
    fontSize: 16,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  treeRow: { marginTop: 8 },
  cta: {
    marginTop: 20,
    borderRadius: 10,
    paddingVertical: 14,
    minHeight: DesignTokens.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  banner: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    padding: 14,
    marginBottom: 8,
  },
  diffRow: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginTop: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  reportInput: {
    borderWidth: 1,
    borderRadius: 10,
    minHeight: 80,
    padding: 10,
    textAlignVertical: 'top',
  },
});
