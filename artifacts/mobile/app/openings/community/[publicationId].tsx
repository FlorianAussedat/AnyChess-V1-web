/**
 * Lot 11 — publication detail + read-only explore + download.
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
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
import {
  downloadCommunityRepertoire,
  getCommunityRemote,
  getDownloadProvenance,
  hasUpdateAvailable,
  seedDemoCommunityCatalog,
  type CommunityPublication,
  MemoryCommunityRemote,
} from '@/lib/communityRepertoires';
import { defaultKeyValueStorage } from '@/lib/storage/AsyncKeyValueStorage';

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

  const load = useCallback(async () => {
    if (!publicationId) return;
    setLoading(true);
    setError(null);
    try {
      const remote = getCommunityRemote();
      if (remote instanceof MemoryCommunityRemote) {
        seedDemoCommunityCatalog(remote);
      }
      const next = await remote.getPublication(publicationId);
      setPub(next);
      if (next) {
        const prov = await getDownloadProvenance(next.id, defaultKeyValueStorage);
        setUpdateBanner(hasUpdateAvailable(prov, next.version));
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
      presentAppDialog({
        title: t('community.downloadSuccess'),
        message: t('community.downloadSuccessBody'),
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

          <Text style={[styles.section, { color: colors.foreground }]}>
            {t('community.treePreview')}
          </Text>
          {pub.content.folders.map((folder) => (
            <View key={folder.id} style={styles.treeRow}>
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
            </View>
          ))}

          {pub.content.sheets.length > 0 ? (
            <>
              <Text style={[styles.section, { color: colors.foreground }]}>
                {t('community.sheetsPreview')}
              </Text>
              {pub.content.sheets.map((sheet) => (
                <Text
                  key={sheet.folderId}
                  style={{ color: colors.mutedForeground, marginTop: 4 }}
                >
                  • {t('community.sheetForFolder', { folderId: sheet.folderId })}
                </Text>
              ))}
            </>
          ) : null}

          <Pressable
            testID="community-download"
            disabled={busy || !cloud.user}
            onPress={() => void onDownload()}
            style={[
              styles.cta,
              {
                backgroundColor: colors.primary,
                opacity: busy || !cloud.user ? 0.5 : 1,
              },
            ]}
          >
            <Text style={{ color: colors.primaryForeground, fontWeight: '700' }}>
              {cloud.user
                ? t('community.download')
                : t('community.signInToDownload')}
            </Text>
          </Pressable>
          <Text style={{ color: colors.mutedForeground, fontSize: 12, marginTop: 8 }}>
            {t('community.downloadHint')}
          </Text>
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
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  banner: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
  },
});
