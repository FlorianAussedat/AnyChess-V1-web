/**
 * SQLite Essai remount of the historical backup screen.
 * Local generations stay available. Cloud copies are explicit and stay closed to business sync.
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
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
import { backupCountLabel } from '@/lib/i18n/backupCountLabel';
import { getActiveCloudEngine } from '@/lib/cloud/cloudStore';
import { DesignTokens } from '@/constants/designTokens';
import { presentAppDialog } from '@/lib/ui/appDialogStore';
import {
  createGuestGenerationBackup,
  readGuestBackupCard,
  readGuestBackupCatalog,
  restoreGuestGenerationBackup,
  type GuestBackupCard,
} from '@/lib/sqlitePreview/guestBackupSession';
import { formatBackupWhen } from '@/lib/sqlitePreview/guestBackupPresentation';
import {
  createSqliteCloudBackup,
  listSqliteCloudBackups,
  readInterruptedCloudOperation,
  restoreSqliteCloudBackup,
} from '@/lib/sqlitePreview/sqliteCloudBackupSession';
import {
  formatCloudOperationJournal,
  noteCloudOperationLifecycle,
} from '@/lib/sqlitePreview/sqliteCloudOperationJournal';
import type { SqliteCloudBackupMeta } from '@/lib/sqlitePreview/sqliteCloudBackupRemote';
import { SqliteCloudBackupError, type SqliteCloudBackupStep } from '@/lib/sqlitePreview/sqliteCloudBackupRemote';
import {
  formatSqliteCloudBackupDiagnostic,
  sqliteCloudBackupDiagnostic,
  type SqliteCloudBackupDiagnostic,
} from '@/lib/sqlitePreview/sqliteCloudBackupDiagnostic';
import { copyToClipboard } from '@/lib/clipboard';

const CLOUD_STEP_KEY: Record<SqliteCloudBackupStep, 'backup.cloudStepConsultation' | 'backup.cloudStepPreparation' | 'backup.cloudStepTransfert' | 'backup.cloudStepValidation' | 'backup.cloudStepRestauration'> = {
  consultation: 'backup.cloudStepConsultation',
  preparation: 'backup.cloudStepPreparation',
  transfert: 'backup.cloudStepTransfert',
  validation: 'backup.cloudStepValidation',
  restauration: 'backup.cloudStepRestauration',
};

function formatDiagnosticWhen(iso: string, language: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(language === 'en' ? 'en-AU' : 'fr-AU', {
    timeZone: 'Australia/Sydney',
    dateStyle: 'short',
    timeStyle: 'medium',
  });
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} Ko`;
  return `${(n / (1024 * 1024)).toFixed(1)} Mo`;
}

export default function SqlitePreviewSauvegardesScreen() {
  const { t, language } = useTranslation();
  const colors = useColors();
  const insets = useAppSafeInsets();
  const [latest, setLatest] = useState<GuestBackupCard | null>(null);
  const [previous, setPrevious] = useState<GuestBackupCard | null>(null);
  const [busy, setBusy] = useState(false);
  const [progressLabel, setProgressLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<GuestBackupCard | null>(null);
  const [cloudBackups, setCloudBackups] = useState<SqliteCloudBackupMeta[]>([]);
  const [cloudNote, setCloudNote] = useState<string | null>(null);
  const [cloudPreview, setCloudPreview] = useState<SqliteCloudBackupMeta | null>(null);
  const [cloudDiagnostic, setCloudDiagnostic] = useState<SqliteCloudBackupDiagnostic | null>(null);
  const [cloudCopied, setCloudCopied] = useState(false);
  const [failedCloudRestore, setFailedCloudRestore] = useState<SqliteCloudBackupMeta | null>(null);
  const [interruptedJournal, setInterruptedJournal] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const catalog = await readGuestBackupCatalog();
    setLatest(catalog.currentId ? await readGuestBackupCard(catalog.currentId) : null);
    setPrevious(catalog.previousId ? await readGuestBackupCard(catalog.previousId) : null);
    try {
      setCloudBackups(await listSqliteCloudBackups());
      setCloudNote(null);
      setCloudDiagnostic(null);
      setFailedCloudRestore(null);
      const journal = await readInterruptedCloudOperation();
      setInterruptedJournal(journal ? formatCloudOperationJournal(journal) : null);
    } catch (caught) {
      setCloudBackups([]);
      const code = caught instanceof SqliteCloudBackupError ? caught.code : '';
      const signedOut =
        code === 'sqlite_cloud_backup_not_signed_in' ||
        code === 'sqlite_cloud_backup_guest_refused' ||
        code === 'sqlite_cloud_session_absent';
      const expired = code === 'sqlite_cloud_session_expired';
      const offline = code === 'sqlite_cloud_network_unavailable';
      setCloudNote(
        signedOut
          ? t('backup.cloudSignIn')
          : expired
            ? t('backup.cloudSessionExpired')
            : offline
              ? t('backup.cloudNetwork')
              : t('backup.cloudUnavailable'),
      );
      setCloudDiagnostic(signedOut ? null : sqliteCloudBackupDiagnostic(caught, 'list'));
    }
  }, [t]);

  useEffect(() => {
    void refresh().catch((caught) => {
      setError(caught instanceof Error ? caught.message : t('backup.createFailed'));
    });
    const stopAccount = getActiveCloudEngine().subscribe(() => {
      void refresh().catch(() => undefined);
    });
    const stopLifecycle = AppState.addEventListener('change', (state) => {
      void import('@/lib/sqlitePreview/nativeBackupRuntime').then(async (native) => {
        const owner = (await import('@/lib/sqlitePreview/guestAccess')).admittedGuestSpace()?.owner;
        if (!owner) return;
        await noteCloudOperationLifecycle(native.createNativeBackupFs(), await native.nativeOwnerBackupRoot(owner), state);
      }).catch(() => undefined);
    });
    return () => {
      stopAccount();
      stopLifecycle.remove();
    };
  }, [refresh, t]);

  const whenLabel = (card: GuestBackupCard) =>
    formatBackupWhen(card.savedAtMs, language, t('backup.dateUnknown'));

  const cardBody = (card: GuestBackupCard) => {
    const inventory = card.inventory;
    return [
      whenLabel(card),
      inventory ? backupCountLabel(language, 'game', inventory.gameCount) : t('backup.inventoryUnavailable'),
      inventory ? backupCountLabel(language, 'libraryFolder', inventory.libraryFolderCount) : null,
      inventory ? backupCountLabel(language, 'repertoireFolder', inventory.folderCount) : null,
      inventory ? backupCountLabel(language, 'line', inventory.fileCount) : null,
      card.manifest ? t('backup.fileSize', { size: formatBytes(card.manifest.bytes) }) : null,
      card.valid ? t('backup.validityValid') : t('backup.validityInvalid'),
    ]
      .filter(Boolean)
      .join('\n');
  };

  const onCreate = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setProgressLabel(t('backup.creating'));
    try {
      const manifest = await createGuestGenerationBackup();
      await refresh();
      const card = await readGuestBackupCard(manifest.id);
      presentAppDialog({
        title: t('backup.title'),
        message: t('backup.createSuccessAt', { when: whenLabel(card) }),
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

  const onCloudCreate = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setCloudDiagnostic(null);
    setCloudCopied(false);
    setProgressLabel(t('backup.cloudCreate'));
    try {
      const created = await createSqliteCloudBackup();
      await refresh();
      presentAppDialog({
        title: t('backup.cloudTitle'),
        message: created.deduped ? t('backup.cloudDeduped') : t('backup.cloudCreated'),
        variant: 'info',
        actions: [{ label: t('common.close'), onPress: () => {} }],
      });
    } catch (caught) {
      const code = caught instanceof SqliteCloudBackupError ? caught.code : '';
      setCloudNote(
        code === 'sqlite_cloud_backup_integrity'
          ? t('backup.cloudIntegrity')
          : code === 'sqlite_cloud_session_expired'
            ? t('backup.cloudSessionExpired')
            : code === 'sqlite_cloud_network_unavailable'
              ? t('backup.cloudNetwork')
              : t('backup.cloudFailed'),
      );
      setCloudDiagnostic(sqliteCloudBackupDiagnostic(caught, 'create'));
    } finally {
      setBusy(false);
      setProgressLabel(null);
    }
  };

  const runCloudRestore = async (backup: SqliteCloudBackupMeta) => {
    setCloudPreview(null);
    setBusy(true);
    setError(null);
    setProgressLabel(t('backup.restoring'));
    try {
      await restoreSqliteCloudBackup(backup.id);
      await refresh();
      presentAppDialog({
        title: t('backup.cloudTitle'),
        message: t('backup.restoreSuccess'),
        variant: 'info',
        actions: [{ label: t('common.close'), onPress: () => {} }],
      });
    } catch (caught) {
      const code = caught instanceof SqliteCloudBackupError ? caught.code : caught instanceof Error ? caught.message : '';
      setCloudNote(
        code === 'sqlite_cloud_restore_applied_reopen_failed'
          ? t('backup.cloudAppliedReopen')
          : code.startsWith('sqlite_cloud_restore_')
            ? t('backup.cloudPending')
            : code === 'sqlite_cloud_network_unavailable' || code === 'sqlite_cloud_timeout'
              ? t('backup.cloudNetwork')
              : /integrity|digest|incomplete/.test(code)
                ? t('backup.cloudIntegrity')
                : t('backup.restoreFailedUnconfirmed'),
      );
      setCloudDiagnostic(sqliteCloudBackupDiagnostic(caught, 'restore'));
      setFailedCloudRestore(backup);
    } finally {
      setBusy(false);
      setProgressLabel(null);
    }
  };

  const runRestore = async (card: GuestBackupCard) => {
    setPreview(null);
    setBusy(true);
    setError(null);
    setProgressLabel(t('backup.restoring'));
    try {
      await restoreGuestGenerationBackup(card.id);
      await refresh();
      presentAppDialog({
        title: t('backup.title'),
        message: t('backup.restoreSuccessAt', { when: whenLabel(card) }),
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

  const renderCard = (title: string, card: GuestBackupCard, testID: string, restoreTestID: string) => (
    <View
      style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
      testID={testID}
    >
      <Text
        style={{
          color: colors.foreground,
          fontFamily: DesignTokens.typography.weightSemiBold,
          fontSize: 16,
        }}
      >
        {title}
      </Text>
      <Text style={{ color: colors.mutedForeground, fontSize: 13, lineHeight: 20 }}>{cardBody(card)}</Text>
      <Pressable
        onPress={() => setPreview(card)}
        disabled={busy || !card.valid}
        style={({ pressed }) => [
          styles.secondaryBtn,
          {
            borderColor: colors.primary,
            opacity: busy || !card.valid ? 0.5 : pressed ? 0.85 : 1,
          },
        ]}
        testID={restoreTestID}
      >
        <Text
          style={{
            color: colors.primary,
            fontFamily: DesignTokens.typography.weightSemiBold,
            textAlign: 'center',
          }}
        >
          {t('backup.restoreThis')}
        </Text>
      </Pressable>
    </View>
  );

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

      {latest ? (
        renderCard(t('backup.latestCard'), latest, 'sauvegardes-latest', 'sauvegardes-restore')
      ) : (
        <Text style={{ color: colors.mutedForeground }} testID="sauvegardes-status">
          {t('backup.statusNone')}
        </Text>
      )}

      {previous
        ? renderCard(t('backup.previousCard'), previous, 'sauvegardes-previous', 'sauvegardes-restore-previous')
        : null}

      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]} testID="sauvegardes-cloud">
        <Text
          style={{
            color: colors.foreground,
            fontFamily: DesignTokens.typography.weightSemiBold,
            fontSize: 16,
          }}
        >
          {t('backup.cloudTitle')}
        </Text>
        <Text style={{ color: colors.mutedForeground, fontSize: 13, lineHeight: 20 }}>{t('backup.cloudHint')}</Text>
        <Text style={{ color: colors.mutedForeground, fontSize: 13, lineHeight: 20 }}>{t('backup.cloudAppNote')}</Text>
        {interruptedJournal ? (
          <View style={{ gap: 8 }} testID="sauvegardes-cloud-journal">
            <Text style={{ color: colors.mutedForeground, fontSize: 13, lineHeight: 20 }}>
              {t('backup.cloudJournalInterrupted')}
            </Text>
            <Pressable
              onPress={() => {
                void copyToClipboard(interruptedJournal).then((ok) => {
                  setCloudCopied(ok);
                });
              }}
              style={({ pressed }) => [styles.secondaryBtn, { borderColor: colors.primary, opacity: pressed ? 0.85 : 1 }]}
              testID="sauvegardes-cloud-journal-copy"
            >
              <Text style={{ color: colors.primary, fontFamily: DesignTokens.typography.weightSemiBold, textAlign: 'center' }}>
                {cloudCopied ? t('backup.cloudCopied') : t('backup.cloudJournalCopy')}
              </Text>
            </Pressable>
          </View>
        ) : null}
        {cloudNote ? (
          <Text style={{ color: cloudDiagnostic ? colors.destructive : colors.mutedForeground }} testID="sauvegardes-cloud-note">
            {cloudNote}
          </Text>
        ) : null}
        {cloudDiagnostic ? (
          <View style={{ gap: 8 }} testID="sauvegardes-cloud-diagnostic">
            <Text style={{ color: colors.mutedForeground, fontSize: 13, lineHeight: 20 }}>
              {t('backup.cloudStep')} : {t(CLOUD_STEP_KEY[cloudDiagnostic.step])}
              {'\n'}
              {t('backup.cloudCode')} : {cloudDiagnostic.code}
              {'\n'}
              {t('backup.cloudWhen')} : {formatDiagnosticWhen(cloudDiagnostic.atIso, language)}
              {'\n'}
              {cloudDiagnostic.substep}
            </Text>
            <Pressable
              onPress={() => {
                void copyToClipboard(formatSqliteCloudBackupDiagnostic(cloudDiagnostic)).then((ok) => {
                  setCloudCopied(ok);
                });
              }}
              style={({ pressed }) => [styles.secondaryBtn, { borderColor: colors.primary, opacity: pressed ? 0.85 : 1 }]}
              testID="sauvegardes-cloud-copy"
            >
              <Text style={{ color: colors.primary, fontFamily: DesignTokens.typography.weightSemiBold, textAlign: 'center' }}>
                {cloudCopied ? t('backup.cloudCopied') : t('backup.cloudCopy')}
              </Text>
            </Pressable>
            {cloudDiagnostic.retry ? (
              <Pressable
                onPress={() => {
                  if (cloudDiagnostic.retry === 'create') void onCloudCreate();
                  else if (cloudDiagnostic.retry === 'list') void refresh();
                  else if (cloudDiagnostic.retry === 'restore' && failedCloudRestore) setCloudPreview(failedCloudRestore);
                }}
                disabled={busy}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  { borderColor: colors.primary, opacity: busy ? 0.5 : pressed ? 0.85 : 1 },
                ]}
                testID="sauvegardes-cloud-retry"
              >
                <Text style={{ color: colors.primary, fontFamily: DesignTokens.typography.weightSemiBold, textAlign: 'center' }}>
                  {t('backup.cloudRetry')}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        <Pressable
          onPress={() => void onCloudCreate()}
          disabled={busy || cloudNote === t('backup.cloudSignIn')}
          style={({ pressed }) => [
            styles.primaryBtn,
            {
              backgroundColor: colors.primary,
              opacity: busy || cloudNote === t('backup.cloudSignIn') ? 0.5 : pressed ? 0.85 : 1,
            },
          ]}
          testID="sauvegardes-cloud-create"
        >
          <Text
            style={{
              color: colors.primaryForeground,
              fontFamily: DesignTokens.typography.weightSemiBold,
              textAlign: 'center',
            }}
          >
            {t('backup.cloudCreate')}
          </Text>
        </Pressable>
        {cloudBackups.length === 0 && !cloudNote ? (
          <Text style={{ color: colors.mutedForeground }} testID="sauvegardes-cloud-empty">
            {t('backup.cloudEmpty')}
          </Text>
        ) : null}
        {cloudBackups.map((backup) => (
          <View key={backup.id} style={{ gap: 8 }} testID={`sauvegardes-cloud-${backup.id}`}>
            <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
              {formatBackupWhen(Date.parse(backup.createdAtIso), language, t('backup.dateUnknown'))}
              {'\n'}
              {t('backup.fileSize', { size: formatBytes(typeof backup.inventory.snapshotBytes === 'number' ? backup.inventory.snapshotBytes : backup.byteSize) })}
            </Text>
            <Pressable
              onPress={() => setCloudPreview(backup)}
              disabled={busy}
              style={({ pressed }) => [
                styles.secondaryBtn,
                { borderColor: colors.primary, opacity: busy ? 0.5 : pressed ? 0.85 : 1 },
              ]}
              testID="sauvegardes-cloud-restore"
            >
              <Text style={{ color: colors.primary, fontFamily: DesignTokens.typography.weightSemiBold, textAlign: 'center' }}>
                {t('backup.cloudRestore')}
              </Text>
            </Pressable>
          </View>
        ))}
      </View>

      <View style={[styles.note, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Text style={{ color: colors.mutedForeground }}>{t('backup.privacyNote')}</Text>
        <Text style={{ color: colors.mutedForeground, marginTop: 6 }}>{t('backup.notEncrypted')}</Text>
      </View>

      <OpeningChoiceModal
        visible={cloudPreview != null}
        title={t('backup.restorePreviewTitle')}
        body={t('backup.cloudRestoreWarning')}
        testID="sauvegardes-cloud-restore-modal"
        actions={[
          {
            label: t('backup.restoreConfirm'),
            primary: true as const,
            testID: 'sauvegardes-cloud-restore-confirm',
            onPress: () => {
              if (cloudPreview) void runCloudRestore(cloudPreview);
            },
          },
          {
            label: t('backup.restoreCancel'),
            testID: 'sauvegardes-cloud-restore-cancel',
            onPress: () => setCloudPreview(null),
          },
        ]}
      />

      <OpeningChoiceModal
        visible={preview != null}
        title={t('backup.restorePreviewTitle')}
        body={
          preview
            ? `${cardBody(preview)}\n\n${t('backup.restoreWarning')}`
            : t('backup.restoreWarning')
        }
        testID="sauvegardes-restore-modal"
        actions={[
          {
            label: t('backup.restoreConfirm'),
            primary: true as const,
            testID: 'sauvegardes-restore-confirm',
            onPress: () => {
              if (preview) void runRestore(preview);
            },
          },
          {
            label: t('backup.restoreCancel'),
            testID: 'sauvegardes-restore-cancel',
            onPress: () => setPreview(null),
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
  card: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    padding: 14,
    gap: 10,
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
