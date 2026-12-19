/**
 * Lot 10 — Mes données / Sync & private cloud backups.
 * Visual polish deferred to lot 12; reuse Eclipse tokens and safe areas.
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
import { useRouter } from 'expo-router';
import { ScreenHeader } from '@/components/ScreenHeader';
import { BooleanSettingRow } from '@/components/ui/BooleanSettingRow';
import { ProfilNavRow } from '@/components/profil/ProfilNavRow';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useColors } from '@/hooks/useColors';
import { useCloudAccount } from '@/hooks/useCloudAccount';
import { usePreferences } from '@/hooks/usePreferences';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import { presentAppDialog } from '@/lib/ui/appDialogStore';
import { confirmAction } from '@/lib/openings/confirmAction';
import { getActiveCloudEngine } from '@/lib/cloud/cloudStore';
import {
  comparePostRestoreStates,
  resolvePostRestoreDecision,
  type PostRestoreCompareResult,
} from '@/lib/cloud/postRestoreResume';
import {
  createPrivateCloudBackup,
  listPrivateCloudBackups,
  restorePrivateCloudBackup,
} from '@/lib/cloud/privateCloudBackups';
import type { CloudPrivateBackupMeta } from '@/lib/cloud/types';
import {
  listUnresolvedSyncConflicts,
  resolveSyncConflict,
  type ResolveSyncConflictChoice,
  type SyncConflictEntry,
} from '@/lib/cloud/syncConflicts';
import {
  readCloudAutoSyncEnabled,
  writeCloudAutoSyncEnabled,
} from '@/lib/cloud/autoSyncPreference';
import { readPersistedCloudHold } from '@/lib/personalBackup/restoreJournal';
import { defaultKeyValueStorage } from '@/lib/storage/AsyncKeyValueStorage';
import { decideCloudTransfer } from '@/lib/cloud/syncTransport';

function formatWhen(iso: string | null | undefined, language: string): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString(language === 'fr' ? 'fr-FR' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return iso;
  }
}

export default function MesDonneesScreen() {
  const { t, language } = useTranslation();
  const colors = useColors();
  const insets = useAppSafeInsets();
  const router = useRouter();
  const cloud = useCloudAccount();
  const { syncOnWifiOnly, updatePreferences } = usePreferences();

  const [busy, setBusy] = useState(false);
  const [hold, setHold] = useState(false);
  const [compare, setCompare] = useState<PostRestoreCompareResult | null>(null);
  const [backups, setBackups] = useState<CloudPrivateBackupMeta[]>([]);
  const [showAllBackups, setShowAllBackups] = useState(false);
  const [remoteAvailable, setRemoteAvailable] = useState(true);
  const [cloudAvailability, setCloudAvailability] = useState<string>('available');
  const [conflicts, setConflicts] = useState<SyncConflictEntry[]>([]);
  const [expandedConflictId, setExpandedConflictId] = useState<string | null>(null);
  const [pendingConflictChoice, setPendingConflictChoice] = useState<{
    entry: SyncConflictEntry;
    choice: ResolveSyncConflictChoice;
  } | null>(null);
  const [autoSync, setAutoSync] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const engine = getActiveCloudEngine();
    const held =
      engine.isPersonalBackupHold() ||
      (await readPersistedCloudHold(defaultKeyValueStorage)) != null;
    setHold(held);
    if (held) {
      const cmp = await comparePostRestoreStates({
        remote: engine.remoteHandle(),
        userId: engine.getState().user?.id ?? null,
      });
      setCompare(cmp);
    } else {
      setCompare(null);
    }
    const listed = await listPrivateCloudBackups({
      remote: engine.remoteHandle(),
      userId: engine.getState().user?.id ?? null,
    });
    if (listed.ok) {
      setBackups(listed.backups);
      setRemoteAvailable(listed.remoteAvailable);
      setCloudAvailability(listed.availability);
      setError(null);
    } else {
      setBackups([]);
      setRemoteAvailable(false);
      setCloudAvailability(listed.availability);
      if (listed.reason === 'migration-pending') {
        setError(t('mesData.cloudBackupMigrationPending'));
      } else if (listed.reason === 'access-denied') {
        setError(t('mesData.cloudBackupAccessDenied'));
      } else if (listed.reason === 'quota') {
        setError(t('mesData.quotaReached'));
      } else if (listed.reason === 'network' || listed.reason === 'error') {
        setError(t('mesData.networkError'));
      } else if (listed.reason === 'remote-unsupported') {
        setError(t('mesData.cloudBackupUnavailable'));
      } else {
        setError(null);
      }
    }
    setConflicts(await listUnresolvedSyncConflicts(defaultKeyValueStorage));
    setAutoSync(await readCloudAutoSyncEnabled(defaultKeyValueStorage));
  }, [t]);

  useEffect(() => {
    void refresh();
  }, [refresh, cloud.status, cloud.lastSyncedAt, cloud.user?.id]);

  const includesScore =
    Boolean(getActiveCloudEngine().remoteHandle().openingScoreRemote) &&
    cloud.scoreSchemaPending !== true &&
    cloud.scoreStoreUnavailable !== true;
  const statusLabel = useMemo(() => {
    if (hold) return t('mesData.hold');
    if (conflicts.length > 0) {
      return t('mesData.conflictsCount', { count: conflicts.length });
    }
    if (cloud.status === 'synced') return t(includesScore ? 'mesData.scoreSynced' : 'mesData.synced');
    if (cloud.status === 'pending') return t('mesData.pending');
    if (cloud.status === 'unconfigured') return t('mesData.syncUnavailable');
    if (cloud.status === 'offline') return t('mesData.offline');
    if (cloud.status === 'syncing') return t('mesData.syncing');
    if (cloud.status === 'error') {
      if (cloud.lastError === 'schema_missing' || cloud.lastError === 'schema_revision_missing') return t('mesData.syncMigration');
      if (cloud.lastError === 'remote_service') return t('mesData.syncUnavailable');
      if (cloud.lastError === 'session_expired') return t('mesData.syncSessionExpired');
      if (cloud.lastError === 'sync_conflict') return t('mesData.syncConflict');
      return cloud.lastError === 'offline' || cloud.lastError === 'sync_failed'
        ? t('mesData.networkError')
        : t('mesData.error');
    }
    if (cloud.status === 'waiting_wifi') return t('mesData.waitingWifi');
    return t('mesData.pending');
  }, [hold, conflicts.length, cloud.status, cloud.lastError, includesScore, t]);

  const statusTone =
    hold || cloud.status === 'error' || conflicts.length > 0
      ? colors.destructive
      : cloud.status === 'synced' && !hold
        ? '#3D9A5F'
        : colors.mutedForeground;

  const visibleBackups = showAllBackups ? backups : backups.slice(0, 8);
  const lastAuto = backups.find((b) => b.source === 'automatic') ?? null;
  const lastManual =
    backups.find((b) => b.source !== 'automatic') ?? backups[0] ?? null;

  const lastSyncLabel = cloud.lastSyncedAt
    ? t('mesData.lastSync', {
        when: formatWhen(cloud.lastSyncedAt, language),
      })
    : t('mesData.lastSyncNever');

  const onSyncNow = async () => {
    if (busy || hold) return;
    setBusy(true);
    setError(null);
    try {
      const decision = await decideCloudTransfer(false);
      if (decision.defer) {
        confirmAction(
          t('cloud.syncOnCellularTitle'),
          t('cloud.syncOnCellularBody'),
          () => {
            void cloud.sync({ allowCellular: true });
          },
          { confirmLabel: t('cloud.syncOnCellularConfirm') },
        );
      } else {
        await cloud.sync({ allowCellular: true });
      }
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const onCreateCloudBackup = async () => {
    if (busy || !cloud.user) return;
    setBusy(true);
    setError(null);
    try {
      const result = await createPrivateCloudBackup({
        remote: getActiveCloudEngine().remoteHandle(),
        userId: cloud.user.id,
      });
      if (!result.ok) {
        setError(
          result.reason === 'too-large'
            ? t('backup.scoreBackupTooLarge')
            : result.reason === 'quota'
              ? t('mesData.quotaReached')
              : result.reason === 'remote-unsupported'
                ? t('mesData.cloudBackupUnavailable')
                : t('mesData.cloudBackupFailed'),
        );
        return;
      }
      presentAppDialog({
        title: t('mesData.cloudBackups'),
        message: result.deduped
          ? t('mesData.cloudBackupDeduped')
          : t('mesData.cloudBackupCreated'),
        variant: 'info',
        actions: [{ label: t('common.close'), onPress: () => {} }],
      });
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const onRestoreCloud = (backup: CloudPrivateBackupMeta) => {
    if (busy || !cloud.user) return;
    confirmAction(
      t('mesData.restoreCloud'),
      [t('backup.restoreWarning'), backup.inventory.scoreEventCount !== undefined
        ? t('backup.scoreRestoreCount', { count: backup.inventory.scoreEventCount })
        : t('backup.scoreRestoreKeep')].join('\n\n'),
      () => {
        void (async () => {
          setBusy(true);
          setError(null);
          try {
            const report = await restorePrivateCloudBackup({
              backupId: backup.id,
              remote: getActiveCloudEngine().remoteHandle(),
              userId: cloud.user!.id,
            });
            if (!report.ok) {
              setError(t('backup.restoreFailedUnconfirmed'));
              return;
            }
            presentAppDialog({
              title: t('mesData.cloudBackups'),
              message: t('backup.restoreSuccess'),
              variant: 'info',
              actions: [{ label: t('common.close'), onPress: () => {} }],
            });
            await refresh();
          } catch {
            setError(t('backup.restoreFailedUnconfirmed'));
          } finally {
            setBusy(false);
          }
        })();
      },
      { destructive: true, confirmLabel: t('backup.restoreConfirm') },
    );
  };

  const onPostRestore = async (
    decision: 'keep-local' | 'take-remote' | 'defer',
  ) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await resolvePostRestoreDecision({
        decision,
        remote: getActiveCloudEngine().remoteHandle(),
        userId: cloud.user?.id ?? null,
      });
      if (!result.ok) {
        const detail = result.detail ?? result.reason;
        setError(
          /keep_local_atomic_replace_unavailable/i.test(detail)
            ? t('mesData.keepLocalUnavailable')
            : detail,
        );
        return;
      }
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const onConfirmConflict = async () => {
    if (!pendingConflictChoice || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await resolveSyncConflict({
        entry: pendingConflictChoice.entry,
        choice: pendingConflictChoice.choice,
        storage: defaultKeyValueStorage,
      });
      if (!result.ok) {
        setError(result.reason);
        return;
      }
      setPendingConflictChoice(null);
      getActiveCloudEngine().markPending();
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.page,
        {
          paddingTop: insets.top + DesignTokens.spacing.xl,
          paddingBottom: insets.bottom + DesignTokens.spacing.xl,
        },
      ]}
      testID="mes-donnees-screen"
      keyboardShouldPersistTaps="handled"
    >
      <ScreenHeader title={t('mesData.title')} backTestID="mes-donnees-back" />

      <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
        {t('mesData.syncSection')}
      </Text>
      <View
        style={[styles.card, { borderColor: colors.border }]}
        testID="mes-donnees-sync-card"
      >
        <Text
          style={[styles.statusTitle, { color: statusTone }]}
          testID="mes-donnees-sync-status"
        >
          {statusLabel}
        </Text>
        <Text style={{ color: colors.mutedForeground, marginTop: 4 }}>
          {lastSyncLabel}
        </Text>
        {cloud.scoreSchemaPending ? (
          <Text
            style={{ color: colors.mutedForeground, marginTop: 4 }}
            testID="mes-donnees-score-schema-pending"
          >
            {t('mesData.scoreSyncMigration')}
          </Text>
        ) : null}
        {cloud.scoreStoreUnavailable ? (
          <Text
            style={{ color: colors.mutedForeground, marginTop: 4 }}
            testID="mes-donnees-score-store-unavailable"
          >
            {t('mesData.scoreStoreUnavailable')}
          </Text>
        ) : null}
        {cloud.user ? (
          <Pressable
            testID="mes-donnees-sync-now"
            disabled={busy || hold || cloud.status === 'syncing'}
            onPress={() => void onSyncNow()}
            style={({ pressed }) => [
              styles.secondaryBtn,
              {
                borderColor: colors.border,
                opacity: pressed || busy || hold ? 0.6 : 1,
              },
            ]}
          >
            <Text style={{ color: colors.primary }}>{t('mesData.syncNow')}</Text>
          </Pressable>
        ) : null}
      </View>

      {hold && compare?.ok ? (
        <View
          style={[styles.card, { borderColor: colors.border }]}
          testID="mes-donnees-post-restore"
        >
          <Text style={[styles.cardTitle, { color: colors.foreground }]}>
            {t('mesData.postRestoreTitle')}
          </Text>
          <Text style={{ color: colors.mutedForeground, marginTop: 6 }}>
            {t('mesData.postRestoreBody')}
          </Text>
          <Text style={{ color: colors.foreground, marginTop: 10 }}>
            {t('mesData.localSummary', {
              folders: compare.local.inventory.folderCount,
              lines: compare.local.inventory.lineCount,
              attempts: compare.local.inventory.attemptCount,
            })}
          </Text>
          {compare.remote ? (
            <Text style={{ color: colors.foreground, marginTop: 4 }}>
              {t('mesData.remoteSummary', {
                folders: compare.remote.inventory.folderCount,
                lines: compare.remote.inventory.lineCount,
                attempts: compare.remote.inventory.attemptCount,
              })}
            </Text>
          ) : null}
          {compare.identical ? (
            <Text style={{ color: colors.mutedForeground, marginTop: 6 }}>
              {t('mesData.identical')}
            </Text>
          ) : null}
          <Pressable
            testID="mes-donnees-keep-local"
            disabled={busy}
            onPress={() => void onPostRestore('keep-local')}
            style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
          >
            <Text style={{ color: colors.primaryForeground, fontWeight: '600' }}>
              {t('mesData.keepLocal')}
            </Text>
          </Pressable>
          <Pressable
            testID="mes-donnees-take-remote"
            disabled={busy || !compare.remote}
            onPress={() => confirmAction(t('mesData.takeRemote'), t('backup.takeRemoteScoreWarning'), () => void onPostRestore('take-remote'))}
            style={[styles.secondaryBtn, { borderColor: colors.border }]}
          >
            <Text style={{ color: colors.primary }}>{t('mesData.takeRemote')}</Text>
          </Pressable>
          <Pressable
            testID="mes-donnees-defer"
            disabled={busy}
            onPress={() => void onPostRestore('defer')}
            style={[styles.secondaryBtn, { borderColor: colors.border }]}
          >
            <Text style={{ color: colors.mutedForeground }}>{t('mesData.defer')}</Text>
          </Pressable>
        </View>
      ) : null}

      <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
        {t('mesData.conflictsSection')}
      </Text>
      <View
        style={[styles.card, { borderColor: colors.border }]}
        testID="mes-donnees-conflicts"
      >
        {conflicts.length === 0 ? (
          <Text style={{ color: colors.mutedForeground }}>
            {t('mesData.conflictsEmpty')}
          </Text>
        ) : (
          <>
            <Text
              style={{ color: colors.destructive, fontWeight: '600' }}
              testID="mes-donnees-conflicts-count"
            >
              {t('mesData.conflictsCount', { count: conflicts.length })}
            </Text>
            {conflicts.map((entry) => (
              <View key={entry.id} style={{ marginTop: 10 }} testID={`mes-donnees-conflict-${entry.id}`}>
                <Text style={{ color: colors.foreground, fontWeight: '600' }}>
                  {entry.title}
                </Text>
                <Pressable
                  testID={`mes-donnees-conflict-${entry.id}-toggle-full`}
                  onPress={() =>
                    setExpandedConflictId((id) => (id === entry.id ? null : entry.id))
                  }
                >
                  <Text style={{ color: colors.mutedForeground, marginTop: 4, fontSize: 13 }}>
                    {expandedConflictId === entry.id
                      ? entry.currentFull
                      : entry.currentPreview}
                  </Text>
                  <Text style={{ color: colors.mutedForeground, marginTop: 2, fontSize: 13 }}>
                    ↔{' '}
                    {expandedConflictId === entry.id
                      ? entry.alternateFull
                      : entry.alternatePreview}
                  </Text>
                  <Text style={{ color: colors.primary, marginTop: 4, fontSize: 12 }}>
                    {expandedConflictId === entry.id
                      ? t('mesData.conflictHideFull')
                      : t('mesData.conflictShowFull')}
                  </Text>
                </Pressable>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                  {(
                    [
                      ['keep-current', 'mesData.conflictKeepCurrent'],
                      ['keep-alternate', 'mesData.conflictKeepAlternate'],
                      ['keep-both', 'mesData.conflictKeepBoth'],
                    ] as const
                  ).map(([choice, labelKey]) => (
                    <Pressable
                      key={choice}
                      testID={`mes-donnees-conflict-${entry.id}-${choice}`}
                      disabled={busy}
                      onPress={() =>
                        setPendingConflictChoice({ entry, choice })
                      }
                      style={[
                        styles.secondaryBtn,
                        {
                          borderColor: colors.border,
                          marginTop: 0,
                          opacity:
                            pendingConflictChoice?.entry.id === entry.id &&
                            pendingConflictChoice.choice === choice
                              ? 1
                              : 0.85,
                        },
                      ]}
                    >
                      <Text style={{ color: colors.primary, fontSize: 13 }}>
                        {t(labelKey)}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                {pendingConflictChoice?.entry.id === entry.id ? (
                  <Pressable
                    testID={`mes-donnees-conflict-${entry.id}-confirm`}
                    disabled={busy}
                    onPress={() => void onConfirmConflict()}
                    style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
                  >
                    <Text style={{ color: colors.primaryForeground, fontWeight: '700' }}>
                      {t('mesData.conflictConfirm')}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ))}
          </>
        )}
      </View>

      <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
        {t('mesData.cloudBackups')}
      </Text>
      <View
        style={[styles.card, { borderColor: colors.border }]}
        testID="mes-donnees-cloud-backups"
      >
        <Text style={{ color: colors.mutedForeground }}>
          {t('mesData.cloudBackupsHint')}
        </Text>
        {!remoteAvailable ? (
          <Text
            style={{ color: colors.mutedForeground, marginTop: 8 }}
            testID="mes-donnees-cloud-availability"
          >
            {cloudAvailability === 'migration-pending'
              ? t('mesData.cloudBackupMigrationPending')
              : cloudAvailability === 'access-denied'
                ? t('mesData.cloudBackupAccessDenied')
                : cloudAvailability === 'quota'
                  ? t('mesData.quotaReached')
                  : cloudAvailability === 'network'
                    ? t('mesData.networkError')
                    : t('mesData.cloudBackupUnavailable')}
          </Text>
        ) : null}
        {remoteAvailable && backups.length === 0 ? (
          <Text
            style={{ color: colors.mutedForeground, marginTop: 8 }}
            testID="mes-donnees-cloud-empty"
          >
            {t('mesData.cloudBackupEmpty')}
          </Text>
        ) : null}
        {lastAuto ? (
          <Text style={{ color: colors.mutedForeground, marginTop: 6 }} testID="mes-donnees-last-auto">
            {t('mesData.lastAutoBackup', {
              when: formatWhen(lastAuto.createdAtIso, language),
            })}
          </Text>
        ) : null}
        {lastManual ? (
          <Text style={{ color: colors.mutedForeground, marginTop: 4 }} testID="mes-donnees-last-manual">
            {t('mesData.lastManualBackup', {
              when: formatWhen(lastManual.createdAtIso, language),
            })}
          </Text>
        ) : null}
        {backups.length === 0 ? null : (
          visibleBackups.map((b) => (
            <View key={b.id} style={styles.backupRow}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.foreground, fontWeight: '600' }}>
                  {formatWhen(b.createdAtIso, language)}
                  {' · '}
                  {b.source === 'automatic'
                    ? t('mesData.backupAutomatic')
                    : t('mesData.backupManual')}
                </Text>
                <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                  {t('backup.lineCount', { count: b.inventory.lineCount })}
                  {' · '}
                  {t('backup.attemptCount', { count: b.inventory.attemptCount })}
                  {b.inventory.scoreEventCount !== undefined ? (
                    <> · {t('backup.scoreInventory', { count: b.inventory.scoreEventCount })}</>
                  ) : null}
                </Text>
              </View>
              <Pressable
                testID={`mes-donnees-restore-${b.id}`}
                onPress={() => onRestoreCloud(b)}
                disabled={busy}
              >
                <Text style={{ color: colors.primary }}>{t('mesData.restoreCloud')}</Text>
              </Pressable>
            </View>
          ))
        )}
        {!showAllBackups && backups.length > 8 ? (
          <Pressable
            testID="mes-donnees-show-all-backups"
            onPress={() => setShowAllBackups(true)}
            style={[styles.secondaryBtn, { borderColor: colors.border }]}
          >
            <Text style={{ color: colors.primary }}>
              {t('mesData.showAllBackups', { count: backups.length })}
            </Text>
          </Pressable>
        ) : null}
        <Pressable
          testID="mes-donnees-create-cloud-backup"
          disabled={busy || !cloud.user}
          onPress={() => void onCreateCloudBackup()}
          style={({ pressed }) => [
            styles.primaryBtn,
            {
              backgroundColor: '#C9922A',
              opacity: pressed || busy || !cloud.user ? 0.65 : 1,
            },
          ]}
        >
          {busy ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={{ color: '#fff', fontWeight: '700' }}>
              {t('mesData.createCloudBackup')}
            </Text>
          )}
        </Pressable>
      </View>

      <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
        {t('mesData.prefsSection')}
      </Text>
      <View style={[styles.card, { borderColor: colors.border }]}>
        <BooleanSettingRow
          label={t('mesData.autoSync')}
          value={autoSync && !!cloud.user}
          onToggle={() => {
            if (!cloud.user) return;
            const next = !autoSync;
            setAutoSync(next);
            void writeCloudAutoSyncEnabled(next, defaultKeyValueStorage);
          }}
          testID="mes-donnees-auto-sync"
        />
        <BooleanSettingRow
          label={t('mesData.wifiOnly')}
          value={syncOnWifiOnly}
          onToggle={() => {
            void updatePreferences({ syncOnWifiOnly: !syncOnWifiOnly });
          }}
          testID="mes-donnees-wifi-only"
        />
      </View>

      <View style={styles.section}>
        <ProfilNavRow
          label={t('mesData.localBackupsLink')}
          onPress={() => router.push('/sauvegardes')}
          testID="mes-donnees-local-backups"
        />
      </View>

      {error ? (
        <Text
          testID="mes-donnees-error"
          style={{ color: colors.destructive, marginTop: 12 }}
        >
          {error}
        </Text>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: {
    paddingHorizontal: DesignTokens.spacing.lg,
    gap: DesignTokens.spacing.md,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginTop: DesignTokens.spacing.md,
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: DesignTokens.radius.md,
    padding: DesignTokens.spacing.md,
    gap: 8,
  },
  cardTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  statusTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  primaryBtn: {
    marginTop: 10,
    borderRadius: DesignTokens.radius.md,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  secondaryBtn: {
    marginTop: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: DesignTokens.radius.md,
    paddingVertical: 11,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  backupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
  },
  prefRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
  },
  section: {
    marginTop: 4,
  },
});
