/**
 * Lot 11 — publish / update a repertoire folder to the community catalog.
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useColors } from '@/hooks/useColors';
import { useCloudAccount } from '@/hooks/useCloudAccount';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import { presentAppDialog } from '@/lib/ui/appDialogStore';
import { repertoireService } from '@/lib/repertoire';
import { collectDescendantFolderIds } from '@/lib/repertoire/folderTree';
import {
  buildPublishContent,
  getCommunityRemote,
  publishCommunityRepertoire,
  type CommunityLanguage,
  type CommunitySide,
} from '@/lib/communityRepertoires';

export default function CommunityPublishScreen() {
  const { folderId, publicationId } = useLocalSearchParams<{
    folderId?: string;
    publicationId?: string;
  }>();
  const { t } = useTranslation();
  const colors = useColors();
  const insets = useAppSafeInsets();
  const router = useRouter();
  const cloud = useCloudAccount();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [author, setAuthor] = useState('');
  const [side, setSide] = useState<CommunitySide>('white');
  const [language, setLanguage] = useState<CommunityLanguage>('fr');
  const [rights, setRights] = useState(false);
  const [preview, setPreview] = useState<string>('');
  const [busy, setBusy] = useState(false);

  const scopeFolderIds = useMemo(() => {
    if (!folderId) return [] as string[];
    const folders = repertoireService.getFolders();
    return collectDescendantFolderIds(folders, folderId);
  }, [folderId]);

  useEffect(() => {
    void (async () => {
      await repertoireService.ensureLoaded();
      if (!folderId) return;
      const folder = repertoireService.getFolder(folderId);
      if (folder) {
        setTitle(folder.name);
        setSide(folder.side === 'black' ? 'black' : 'white');
      }
      // Never auto-fill the account email as the public author name.
      try {
        const built = await buildPublishContent({
          rootFolderId: folderId,
          folderIds: collectDescendantFolderIds(
            repertoireService.getFolders(),
            folderId,
          ),
        });
        setPreview(
          t('community.publishPreviewStats', {
            folders: built.content.folders.length,
            files: built.fileCount,
            sheets: built.sheetCount,
            lines: built.lineCount,
            comments: built.hasPgnComments
              ? Math.round(built.commentCoverage * 100)
              : 0,
            bytes: built.byteSize,
          }),
        );
      } catch (e) {
        setPreview(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [folderId, t]);

  const onPublish = async () => {
    if (!folderId || busy) return;
    setBusy(true);
    try {
      const result = await publishCommunityRepertoire({
        authorId: cloud.user?.id ?? null,
        remote: getCommunityRemote(),
        draft: {
          rootFolderId: folderId,
          folderIds: scopeFolderIds,
          title,
          description,
          publicAuthorName: author,
          side,
          language,
          rightsAttested: rights,
          publicationId: publicationId || undefined,
        },
      });
      if (!result.ok) {
        presentAppDialog({
          title: t('community.publishFailed'),
          message: result.detail ?? result.reason,
          variant: 'info',
          actions: [{ label: t('common.close'), onPress: () => {} }],
        });
        return;
      }
      presentAppDialog({
        title: t('community.publishSuccess'),
        message: t('community.publishSuccessBody'),
        variant: 'info',
        actions: [
          {
            label: t('community.viewPublication'),
            onPress: () => router.replace(`/openings/community/${result.meta.id}`),
          },
          { label: t('common.close'), onPress: () => router.back() },
        ],
      });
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
      testID="community-publish-root"
    >
      <ScreenHeader backTestID="community-publish-back" />
      <ScrollView contentContainerStyle={{ gap: 10, paddingBottom: 32 }}>
        <Text style={[styles.title, { color: colors.foreground }]}>
          {publicationId ? t('community.updatePublication') : t('community.publishTitle')}
        </Text>
        <Text style={{ color: colors.mutedForeground }}>{t('community.publishLead')}</Text>

        <Field label={t('community.fieldTitle')} value={title} onChangeText={setTitle} colors={colors} testID="community-publish-title" />
        <Field
          label={t('community.fieldDescription')}
          value={description}
          onChangeText={setDescription}
          colors={colors}
          multiline
          testID="community-publish-description"
        />
        <Field
          label={t('community.fieldAuthor')}
          value={author}
          onChangeText={setAuthor}
          colors={colors}
          testID="community-publish-author"
        />

        <Text style={{ color: colors.mutedForeground }}>{t('community.fieldSide')}</Text>
        <View style={styles.row}>
          {(['white', 'black'] as const).map((s) => (
            <Pressable
              key={s}
              onPress={() => setSide(s)}
              style={[
                styles.chip,
                {
                  backgroundColor: side === s ? colors.primary : colors.card,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                style={{
                  color: side === s ? colors.primaryForeground : colors.foreground,
                }}
              >
                {s === 'white' ? t('community.sideWhite') : t('community.sideBlack')}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text style={{ color: colors.mutedForeground }}>{t('community.fieldLanguage')}</Text>
        <View style={styles.row}>
          {(['fr', 'en'] as const).map((lang) => (
            <Pressable
              key={lang}
              onPress={() => setLanguage(lang)}
              style={[
                styles.chip,
                {
                  backgroundColor: language === lang ? colors.primary : colors.card,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                style={{
                  color:
                    language === lang ? colors.primaryForeground : colors.foreground,
                }}
              >
                {lang.toUpperCase()}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text style={{ color: colors.foreground, marginTop: 8 }}>{preview}</Text>
        <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
          {t('community.publishExclusions')}
        </Text>

        <View style={styles.rightsRow}>
          <Switch
            testID="community-publish-rights"
            value={rights}
            onValueChange={setRights}
          />
          <Text style={{ color: colors.foreground, flex: 1 }}>
            {t('community.rightsAttest')}
          </Text>
        </View>

        <Pressable
          testID="community-publish-submit"
          disabled={busy || !rights || !cloud.user}
          onPress={() => void onPublish()}
          style={[
            styles.cta,
            {
              backgroundColor: colors.primary,
              opacity: busy || !rights || !cloud.user ? 0.5 : 1,
            },
          ]}
        >
          {busy ? (
            <ActivityIndicator color={colors.primaryForeground} />
          ) : (
            <Text style={{ color: colors.primaryForeground, fontWeight: '700' }}>
              {t('community.publishConfirm')}
            </Text>
          )}
        </Pressable>
      </ScrollView>
    </View>
  );
}

function Field(props: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  colors: ReturnType<typeof useColors>;
  multiline?: boolean;
  testID?: string;
}) {
  return (
    <View>
      <Text style={{ color: props.colors.mutedForeground, marginBottom: 4 }}>
        {props.label}
      </Text>
      <TextInput
        testID={props.testID}
        value={props.value}
        onChangeText={props.onChangeText}
        multiline={props.multiline}
        style={{
          borderWidth: 1,
          borderColor: props.colors.border,
          backgroundColor: props.colors.card,
          color: props.colors.foreground,
          borderRadius: 12,
          paddingHorizontal: 12,
          paddingVertical: 10,
          minHeight: props.multiline ? 80 : undefined,
          textAlignVertical: props.multiline ? 'top' : 'center',
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingHorizontal: DesignTokens.spacing.xl - 2,
  },
  title: {
    fontSize: 22,
    fontFamily: DesignTokens.typography.weightBold,
  },
  row: { flexDirection: 'row', gap: 8 },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  rightsRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8 },
  cta: {
    marginTop: 12,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
});
