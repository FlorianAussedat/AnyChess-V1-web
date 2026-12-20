/**
 * SQLite Essai remount of the historical backup screen.
 * Local generations only. Historical .anychess files, accounts, and cloud sync stay closed.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { ScreenHeader } from '@/components/ScreenHeader';
import { OpeningChoiceModal } from '@/components/openings/OpeningChoiceModal';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import { presentAppDialog } from '@/lib/ui/appDialogStore';
import {
  createGuestGenerationBackup,
  readCurrentGuestBackup,
  readGuestBackupCatalog,
  readLiveGuestBackupInventory,
  restoreGuestGenerationBackup,
} from '@/lib/sqlitePreview/guestBackupSession';
import type { GuestBackupInventory } from '@/lib/sqlitePreview/guestSnapshotValidate';
import type { BackupManifest } from '@/lib/sqlitePreview/generationBackupProtocol';

function formatBytes(n: number): string {
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} Ko`;
  return `${(n / (1024 * 1024)).toFixed(1)} Mo`;
}

export default function SqlitePreviewSauvegardesScreen() {
  const { t } = useTranslation();
  const colors = useColors();
  const insets = useAppSafeInsets();
  const [inventory, setInventory] = useState<GuestBackupInventory | null>(null);
  const [current, setCurrent] = useState<BackupManifest | null>(null);
  const [previousId, setPreviousId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progressLabel, setProgressLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [live, manifest, catalog] = await Promise.all([
      readLiveGuestBackupInventory(),
      readCurrentGuestBackup(),
      readGuestBackupCatalog(),
    ]);
    setInventory(live);
    setCurrent(manifest);
    setPreviousId(catalog.previousId);
  }, []);

  useEffect(() => {
    void refresh().catch((caught) => {
      setError(caught instanceof Error ? caught.message : t('backup.createFailed'));
    });
  }, [refresh, t]);

  const rows = useMemo(() => {
    if (!inventory) return [];
    return [
      {
        key: 'library-folders',
        label: t('backup.libraryFolders'),
        value: t('backup.folderCount', { count: inventory.libraryFolderCount }),
      },
      {
        key: 'repertoire-folders',
        label: t('backup.repertoireFolders'),
        value: t('backup.folderCount', { count: inventory.folderCount }),
      },
      {
        key: 'lines',
        label: t('backup.openingLines'),
        value: t('backup.lineCount', { count: inventory.fileCount }),
      },
      {
        key: 'games',
        label: t('backup.games'),
        value: t('backup.gameCount', { count: inventory.gameCount }),
      },
      {
        key: 'prefs',
        label: t('backup.preferences'),
        value: inventory.preferencesIncluded ? t('backup.preferencesIncluded') : '—',
      },
    ];
  }, [inventory, t]);

  const onCreate = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setProgressLabel(t('backup.creating'));
    try {
      const manifest = await createGuestGenerationBackup();
      setCurrent(manifest);
      await refresh();
      presentAppDialog({
        title: t('backup.title'),
        message: t('backup.createSuccess', { filename: manifest.id }),
        variant: 'info',
        actions: [{ label: t('common.close'), onPress: () => {} }],
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('backup.createFailed'));
    } finally {
      setBusy(false);
      setProgressLabel(null);
    }
  };

  const runRestore = async (backupId: string) => {
    setPreviewId(null);
    setBusy(true);
    setError(null);
    setProgressLabel(t('backup.restoring'));
    try {
      await restoreGuestGenerationBackup(backupId);
      await refresh();
      presentAppDialog({
        title: t('backup.title'),
        message: t('backup.restoreSuccess'),
        variant: 'info',
        actions: [{ label: t('common.close'), onPress: () => {} }],
      });
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : '';
      setError(
        /rollback|pre-restore|identity|digest|integrity/.test(message)
          ? t('backup.restoreFailedVerified')
          : t('backup.restoreFailed'),
      );
    } finally {
      setBusy(false);
      setProgressLabel(null);
    }
  };

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.page,
        {
          paddingTop: insets.contentTop,
          paddingBottom: insets.contentBottom + 24,
        },
      ]}
      testID="sauvegardes-screen"
    >
      <ScreenHeader
        title={t('backup.title')}
        subtitle={t('backup.subtitle')}
        backTestID="sauvegardes-back"
      />

      <View
        style={[styles.statusCard, { backgroundColor: colors.card, borderColor: colors.border }]}
        testID="sauvegardes-status"
      >
        <View
          style={[
            styles.statusDot,
            { backgroundColor: current ? '#2F9E6B' : colors.mutedForeground },
          ]}
        />
        <View style={{ flex: 1, gap: 4 }}>
          <Text
            style={{
              color: colors.foreground,
              fontFamily: DesignTokens.typography.weightSemiBold,
            }}
          >
            {current ? t('backup.statusOk') : t('backup.statusNone')}
          </Text>
          <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
            {current
              ? t('backup.lastBackup', { when: current.id })
              : t('backup.lastBackupNever')}
          </Text>
        </View>
      </View>

      <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
        {t('backup.contentTitle')}
      </Text>
      <View style={styles.inventory}>
        {rows.map((row) => (
          <View key={row.key} style={styles.invRow} testID={`sauvegardes-inv-${row.key}`}>
            <Text style={{ color: colors.foreground }}>{row.label}</Text>
            <Text style={{ color: colors.mutedForeground }}>{row.value}</Text>
          </View>
        ))}
        {current ? (
          <Text
            style={{ color: colors.mutedForeground, marginTop: 4 }}
            testID="sauvegardes-file-size"
          >
            {t('backup.fileSize', { size: formatBytes(current.bytes) })}
          </Text>
        ) : null}
      </View>

      {busy ? (
        <View style={styles.busyRow}>
          <ActivityIndicator color={colors.primary} />
          <Text style={{ color: colors.mutedForeground }}>
            {progressLabel ?? t('backup.creating')}
          </Text>
        </View>
      ) : null}

      {error ? (
        <Text style={{ color: colors.destructive }} testID="sauvegardes-error">
          {error}
        </Text>
      ) : null}

      <Pressable
        onPress={() => void onCreate()}
        disabled={busy}
        style={({ pressed }) => [
          styles.primaryBtn,
          {
            backgroundColor: colors.primary,
            opacity: busy ? 0.5 : pressed ? 0.85 : 1,
          },
        ]}
        testID="sauvegardes-create"
      >
        <Text
          style={{
            color: colors.primaryForeground,
            fontFamily: DesignTokens.typography.weightSemiBold,
            textAlign: 'center',
          }}
        >
          {t('backup.create')}
        </Text>
      </Pressable>

      <Pressable
        onPress={() => {
          if (current) setPreviewId(current.id);
        }}
        disabled={busy || !current}
        style={({ pressed }) => [
          styles.secondaryBtn,
          {
            borderColor: colors.border,
            opacity: busy || !current ? 0.5 : pressed ? 0.85 : 1,
          },
        ]}
        testID="sauvegardes-restore"
      >
        <Text
          style={{
            color: colors.foreground,
            fontFamily: DesignTokens.typography.weightSemiBold,
            textAlign: 'center',
          }}
        >
          {t('backup.restore')}
        </Text>
      </Pressable>

      {previousId ? (
        <Pressable
          onPress={() => setPreviewId(previousId)}
          disabled={busy}
          style={({ pressed }) => [
            styles.secondaryBtn,
            {
              borderColor: colors.border,
              opacity: busy ? 0.5 : pressed ? 0.85 : 1,
            },
          ]}
          testID="sauvegardes-restore-previous"
        >
          <Text
            style={{
              color: colors.foreground,
              fontFamily: DesignTokens.typography.weightSemiBold,
              textAlign: 'center',
            }}
          >
            {previousId}
          </Text>
        </Pressable>
      ) : null}

      <View style={[styles.note, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Text style={{ color: colors.mutedForeground }}>{t('backup.privacyNote')}</Text>
        <Text style={{ color: colors.mutedForeground, marginTop: 6 }}>{t('backup.notEncrypted')}</Text>
      </View>

      <OpeningChoiceModal
        visible={previewId != null}
        title={t('backup.restorePreviewTitle')}
        body={t('backup.restoreWarning')}
        testID="sauvegardes-restore-modal"
        actions={[
          {
            label: t('backup.restoreConfirm'),
            primary: true as const,
            testID: 'sauvegardes-restore-confirm',
            onPress: () => {
              if (previewId) void runRestore(previewId);
            },
          },
          {
            label: t('backup.restoreCancel'),
            testID: 'sauvegardes-restore-cancel',
            onPress: () => setPreviewId(null),
          },
        ]}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: {
    paddingHorizontal: DesignTokens.spacing.screenX,
    gap: 12,
  },
  statusCard: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    padding: 14,
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
  },
  statusDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
  },
  sectionLabel: {
    marginTop: 8,
    fontSize: 11,
    letterSpacing: 0.6,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  inventory: { gap: 8 },
  invRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  primaryBtn: {
    borderRadius: DesignTokens.radius.md,
    paddingVertical: 14,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
  secondaryBtn: {
    borderRadius: DesignTokens.radius.md,
    borderWidth: 1,
    paddingVertical: 14,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
  note: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    padding: 12,
    gap: 8,
  },
  busyRow: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
  },
});
