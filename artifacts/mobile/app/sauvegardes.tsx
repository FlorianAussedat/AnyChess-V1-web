/**
 * Lot 09 — Sauvegardes et restauration (personal .anychess file).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { ScreenHeader } from '@/components/ScreenHeader';
import { OpeningChoiceModal } from '@/components/openings/OpeningChoiceModal';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import { defaultKeyValueStorage } from '@/lib/storage/AsyncKeyValueStorage';
import { presentAppDialog } from '@/lib/ui/appDialogStore';
import { cloudSyncEngine } from '@/lib/cloud/cloudStore';
import {
  CLOUD_ACTIVE_USER_KEY,
  GUEST_OWNER_ID,
} from '@/lib/cloud/syncableKeys';
import {
  createPersonalBackup,
  pickPersonalBackupFile,
  previewPersonalBackup,
  readLastPersonalBackupMeta,
  restorePersonalBackup,
  transferPersonalBackupFile,
  type BackupInventory,
  type BackupPreview,
  type LastPersonalBackupMeta,
} from '@/lib/personalBackup';
import { buildBackupInventory } from '@/lib/personalBackup/inventory';
import { StorageKeys } from '@/lib/storage/StorageKeys';
import {
  classifyPersonalBackupFailure,
  formatPersonalBackupFailure,
  isPersonalBackupAdmissionSuspended,
} from '@/lib/personalBackup/backupFailure';
import { writePersonalBackupCreateArtifact } from '@/lib/personalBackup/createArtifact';
import { decodeAndValidateBackup } from '@/lib/personalBackup/format';
import {
  persistBackupMetadataBestEffort,
  recoverLastValidatedBackup,
  recoverOwnedBackupForTransfer,
  transferRecoveredBackup,
} from '@/lib/personalBackup/recoverySession';
import type { RecoveredBackupArtifact } from '@/lib/personalBackup/artifactStore';
import { readSyncableDocs } from '@/lib/cloud/accountSpace';
import { getActiveGameLibraryStore } from '@/lib/gameLibrary/activeLibraryStore';

function formatBytes(n: number): string {
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} Ko`;
  return `${(n / (1024 * 1024)).toFixed(1)} Mo`;
}

function formatWhen(iso: string, language: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString(language === 'fr' ? 'fr-FR' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return iso;
  }
}

export default function SauvegardesScreen() {
  const { t, language } = useTranslation();
  const colors = useColors();
  const insets = useAppSafeInsets();
  const router = useRouter();
  const [meta, setMeta] = useState<LastPersonalBackupMeta | null>(null);
  const [liveInventory, setLiveInventory] = useState<BackupInventory | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [progressLabel, setProgressLabel] = useState<string | null>(null);
  const [lastFileSize, setLastFileSize] = useState<number | null>(null);
  const [preview, setPreview] = useState<BackupPreview | null>(null);
  const [previewRaw, setPreviewRaw] = useState<string | null>(null);
  const [syncHeld, setSyncHeld] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Create phase succeeded (validated .anychess) — independent of Android transfer. */
  const [createProof, setCreateProof] = useState<{
    filename: string;
    byteSize: number;
    artifactName: string;
  } | null>(null);
  const [createPhase, setCreatePhase] = useState<'idle' | 'ok' | 'failed'>(
    'idle',
  );
  const [validatePhase, setValidatePhase] = useState<'idle' | 'ok' | 'failed'>(
    'idle',
  );
  const [metadataPhase, setMetadataPhase] = useState<
    'idle' | 'ok' | 'failed' | 'skipped'
  >('idle');
  const [recovered, setRecovered] = useState<RecoveredBackupArtifact | null>(
    null,
  );
  const [exportPhase, setExportPhase] = useState<
    'idle' | 'pending' | 'saved' | 'unavailable' | 'failed' | 'cancelled'
  >('idle');
  const [sharePhase, setSharePhase] = useState<
    'idle' | 'skipped' | 'file' | 'cancelled' | 'failed' | 'unavailable'
  >('idle');
  const [transferPhase, setTransferPhase] = useState<
    | 'idle'
    | 'pending'
    | 'saved'
    | 'shared-file'
    | 'download-started'
    | 'cancelled'
    | 'failed'
  >('idle');

  const refresh = useCallback(
    async (opts?: { retainError?: boolean }) => {
      let last: LastPersonalBackupMeta | null = null;
      try {
        last = await readLastPersonalBackupMeta(defaultKeyValueStorage);
      } catch {
        last = null;
      }
      const artifact = await recoverLastValidatedBackup({
        storage: defaultKeyValueStorage,
      });
      setRecovered(artifact);
      setMeta(last);
      setLastFileSize(artifact?.byteSize ?? last?.byteSize ?? null);
      setSyncHeld(cloudSyncEngine.isPersonalBackupHold());
      try {
        const docs = await readSyncableDocs(defaultKeyValueStorage);
        setLiveInventory(buildBackupInventory(docs));
        return;
      } catch (error) {
        // Published / suspended admission: soft inventory — never report as createFailed.
        if (isPersonalBackupAdmissionSuspended(error)) {
          /* fall through to published store inventory */
        } else if (!opts?.retainError) {
          // Inventory probe only — do not masquerade as a create failure when
          // retainError (post-create/finally) must keep the operation diagnostic.
          const failure = classifyPersonalBackupFailure(error, 'admission');
          setError(
            formatPersonalBackupFailure(failure, t('backup.createFailed')),
          );
          return;
        } else {
          // retainError: skip clobbering; still try published inventory below.
        }
      }
      // Published SQLite: legacy document read is suspended — inventory
      // from the active library store (games/folders) plus last-export meta.
      try {
        const store = getActiveGameLibraryStore();
        const counts = await store.libraryCounts();
        const repertoireDocs: Record<string, string | null> = {
          [StorageKeys.repertoires.key]: await defaultKeyValueStorage.getItem(
            StorageKeys.repertoires.key,
          ),
          [StorageKeys.openingReviewLineActivation.key]: await defaultKeyValueStorage.getItem(
            StorageKeys.openingReviewLineActivation.key,
          ),
        };
        const repertoire = buildBackupInventory(repertoireDocs);
        setLiveInventory({
          folderCount: repertoire.folderCount,
          libraryFolderCount: counts.folders,
          fileCount: repertoire.fileCount,
          lineCount: repertoire.lineCount,
          sheetCount: repertoire.sheetCount,
          attemptCount: repertoire.attemptCount,
          gameCount: counts.games,
          preferencesIncluded: last?.inventory.preferencesIncluded ?? false,
          docKeyCount: last?.inventory.docKeyCount ?? 0,
          scoreEventCount: last?.inventory.scoreEventCount,
        });
      } catch {
        setLiveInventory(last?.inventory ?? null);
      }
    },
    [t],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const inventory = liveInventory;
  const hasSuccessfulBackup = meta != null || recovered != null;

  const statusTitle = hasSuccessfulBackup
    ? t('backup.statusOk')
    : t('backup.statusNone');
  const statusSub = hasSuccessfulBackup
    ? t('backup.lastBackup', {
        when: formatWhen(
          meta?.createdAtIso ?? recovered?.createdAtIso ?? '',
          language,
        ),
      })
    : t('backup.lastBackupNever');

  const onCreate = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setCreateProof(null);
    setCreatePhase('idle');
    setValidatePhase('idle');
    setMetadataPhase('idle');
    setExportPhase('idle');
    setSharePhase('idle');
    setTransferPhase('idle');
    setProgressLabel(t('backup.progressCollect'));
    try {
      const created = await createPersonalBackup({
        includeScore: true,
        onProgress: (p) => {
          if (p.phase === 'collect') setProgressLabel(t('backup.progressCollect'));
          if (p.phase === 'encode') setProgressLabel(t('backup.progressEncode'));
          if (p.phase === 'write') setProgressLabel(t('backup.progressWrite'));
        },
      });
      const decoded = await decodeAndValidateBackup(created.fileText);
      if (!decoded.ok) {
        setValidatePhase('failed');
        throw new Error(`export_self_invalid:${decoded.issue}`);
      }
      setValidatePhase('ok');
      // Create phase: write + read back the internal .anychess before any SAF / share.
      const artifact = await writePersonalBackupCreateArtifact(
        created.filename,
        created.fileText,
      );
      if (Platform.OS !== 'web' && !artifact) {
        throw new Error('create_artifact_missing');
      }
      setCreateProof({
        filename: created.filename,
        byteSize: artifact?.byteSize ?? created.byteSize,
        artifactName: artifact?.artifactName ?? created.filename,
      });
      setCreatePhase('ok');
      setLiveInventory(created.meta.inventory);
      setLastFileSize(artifact?.byteSize ?? created.byteSize);
      const metadata = await persistBackupMetadataBestEffort(
        defaultKeyValueStorage,
        {
          ...created.meta,
          byteSize: artifact?.byteSize ?? created.byteSize,
        },
      );
      setMetadataPhase(metadata);
      if (metadata === 'ok') {
        setMeta({
          ...created.meta,
          byteSize: artifact?.byteSize ?? created.byteSize,
        });
      }
      setExportPhase('pending');
      setTransferPhase('pending');
      setProgressLabel(t('files.export'));
      const exported = await transferPersonalBackupFile(
        'file',
        created.filename,
        created.fileText,
      );
      if (exported.kind === 'saved') {
        setExportPhase('saved');
        setSharePhase('skipped');
        setTransferPhase('saved');
        presentAppDialog({
          title: t('backup.title'),
          message: t('backup.savedToFolder', { filename: created.filename }),
          variant: 'info',
          actions: [{ label: t('common.close'), onPress: () => {} }],
        });
        return;
      }
      if (exported.kind === 'cancelled') {
        setExportPhase('cancelled');
        setSharePhase('skipped');
        setTransferPhase('cancelled');
        return;
      }
      if (exported.kind === 'downloadStarted') {
        setExportPhase('unavailable');
        setSharePhase('skipped');
        setTransferPhase('download-started');
        presentAppDialog({
          title: t('backup.title'),
          message: t('backup.downloadStarted', {
            filename: created.filename,
          }),
          variant: 'info',
          actions: [{ label: t('common.close'), onPress: () => {} }],
        });
        return;
      }
      setExportPhase(exported.kind === 'failed' ? 'failed' : 'unavailable');
      const shared = await transferPersonalBackupFile(
        'share',
        created.filename,
        created.fileText,
      );
      if (shared.kind === 'sharedFile') {
        setSharePhase('file');
        setTransferPhase('shared-file');
        presentAppDialog({
          title: t('backup.title'),
          message: t('backup.sharedFile', { filename: created.filename }),
          variant: 'info',
          actions: [{ label: t('common.close'), onPress: () => {} }],
        });
        return;
      }
      if (shared.kind === 'cancelled') {
        setSharePhase('cancelled');
        setTransferPhase('cancelled');
        return;
      }
      setSharePhase(shared.kind === 'failed' ? 'failed' : 'unavailable');
      setTransferPhase('failed');
      const failure = classifyPersonalBackupFailure(
        shared.kind === 'unavailable' || exported.kind === 'unavailable'
          ? 'transfer_unavailable'
          : 'transfer_failed',
        'transfer',
      );
      setError(formatPersonalBackupFailure(failure, t('backup.createFailed')));
      return;
    } catch (error) {
      setCreatePhase((prev) => (prev === 'ok' ? prev : 'failed'));
      setTransferPhase((prev) => (prev === 'idle' ? 'idle' : prev));
      const failure = classifyPersonalBackupFailure(error);
      const userKey =
        failure.code === 'score_attachment_too_large'
          ? 'backup.scoreBackupTooLarge'
          : 'backup.createFailed';
      setError(formatPersonalBackupFailure(failure, t(userKey)));
    } finally {
      setBusy(false);
      setProgressLabel(null);
      // Never let inventory probe overwrite create/transfer diagnostics.
      await refresh({ retainError: true });
    }
  };

  const onPickRestore = async () => {
    if (busy) return;
    setError(null);
    const picked = await pickPersonalBackupFile();
    if (!picked.ok) {
      if (picked.reason !== 'cancelled') setError(t('backup.invalidFile'));
      return;
    }
    const owner =
      (await defaultKeyValueStorage.getItem(CLOUD_ACTIVE_USER_KEY)) ??
      GUEST_OWNER_ID;
    const previewed = await previewPersonalBackup(picked.text, owner);
    if (!previewed.ok) {
      setError(t('backup.invalidFile'));
      return;
    }
    setPreview(previewed.preview);
    setPreviewRaw(picked.text);
  };

  const runRestore = async (acceptMismatch: boolean) => {
    if (!previewRaw || !preview || busy) return;
    setBusy(true);
    setProgressLabel(t('backup.progressValidate'));
    setError(null);
    try {
      const owner =
        (await defaultKeyValueStorage.getItem(CLOUD_ACTIVE_USER_KEY)) ??
        GUEST_OWNER_ID;
      const report = await restorePersonalBackup({
        raw: previewRaw,
        expectedOwnerId: owner,
        acceptAccountMismatch: acceptMismatch,
        onProgress: (p) => {
          if (p.phase === 'validate')
            setProgressLabel(t('backup.progressValidate'));
          if (p.phase === 'safety') setProgressLabel(t('backup.progressSafety'));
          if (p.phase === 'apply') setProgressLabel(t('backup.progressApply'));
          if (p.phase === 'reload') setProgressLabel(t('backup.progressReload'));
        },
      });
      setPreview(null);
      setPreviewRaw(null);
      const publishedRestore =
        report.ok && 'workspaceRestore' in report
          ? (report as { workspaceRestore?: { verified?: boolean } }).workspaceRestore
          : null;
      if (!report.ok || (publishedRestore && publishedRestore.verified !== true)) {
        const failure = classifyPersonalBackupFailure(
          report.ok ? 'workspace_restore_unverified' : (report.detail ?? report.reason),
          'restore_apply',
        );
        setError(formatPersonalBackupFailure(failure, t('backup.restoreFailedUnconfirmed')));
        return;
      }
      setSyncHeld(true);
      presentAppDialog({
        title: t('backup.title'),
        message: t('backup.restoreSuccess'),
        variant: 'info',
        actions: [{ label: t('common.close'), onPress: () => {} }],
      });
      await refresh();
    } catch (error) {
      const failure = classifyPersonalBackupFailure(error, 'restore_apply');
      const recovery = (error as { restoreRecovery?: { outcome?: string; previousGenerationVerified?: boolean } })
        .restoreRecovery;
      const verified =
        recovery?.outcome === 'aborted' && recovery.previousGenerationVerified === true;
      setError(
        formatPersonalBackupFailure(
          failure,
          t(verified ? 'backup.restoreFailedVerified' : 'backup.restoreFailedUnconfirmed'),
        ),
      );
    } finally {
      setBusy(false);
      setProgressLabel(null);
    }
  };

  const rows = useMemo(() => {
    if (!inventory) return [];
    return [
      {
        key: 'folders',
        label: t('backup.libraryFolders'),
        value: t('backup.folderCount', {
          count: inventory.libraryFolderCount ?? 0,
        }),
      },
      {
        key: 'repertoire-folders',
        label: t('backup.repertoireFolders'),
        value: t('backup.folderCount', { count: inventory.folderCount }),
      },
      {
        key: 'lines',
        label: t('backup.openingLines'),
        value: t('backup.lineCount', { count: inventory.lineCount }),
      },
      {
        key: 'sheets',
        label: t('backup.sheets'),
        value: t('backup.sheetCount', { count: inventory.sheetCount }),
      },
      {
        key: 'attempts',
        label: t('backup.attempts'),
        value: t('backup.attemptCount', { count: inventory.attemptCount }),
      },
      {
        key: 'games',
        label: t('backup.games'),
        value: t('backup.gameCount', { count: inventory.gameCount }),
      },
      {
        key: 'prefs',
        label: t('backup.preferences'),
        value: inventory.preferencesIncluded
          ? t('backup.preferencesIncluded')
          : '—',
      },
    ];
  }, [inventory, t]);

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
        style={[
          styles.statusCard,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
        testID="sauvegardes-status"
      >
        <View
          style={[
            styles.statusDot,
            {
              backgroundColor: hasSuccessfulBackup
                ? '#2F9E6B'
                : colors.mutedForeground,
            },
          ]}
        />
        <View style={{ flex: 1, gap: 4 }}>
          <Text
            style={{
              color: colors.foreground,
              fontFamily: DesignTokens.typography.weightSemiBold,
            }}
          >
            {statusTitle}
          </Text>
          <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
            {statusSub}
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
        {lastFileSize != null ? (
          <Text
            style={{ color: colors.mutedForeground, marginTop: 4 }}
            testID="sauvegardes-file-size"
          >
            {t('backup.fileSize', { size: formatBytes(lastFileSize) })}
          </Text>
        ) : null}
        <Text
          style={{ color: colors.mutedForeground, marginTop: 8, fontSize: 13 }}
          testID="sauvegardes-score-local-only"
        >
          {t('backup.scoreFileIncluded')}
        </Text>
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

      {createProof ? (
        <View style={{ marginBottom: 8 }} testID="sauvegardes-create-ok">
          <Text
            style={{
              color: colors.foreground,
              fontFamily: DesignTokens.typography.weightSemiBold,
            }}
            testID="sauvegardes-create-filename"
          >
            {createProof.filename}
          </Text>
          <Text
            style={{ color: colors.mutedForeground, marginTop: 2, fontSize: 13 }}
            testID="sauvegardes-create-artifact"
          >
            {createProof.artifactName} · {formatBytes(createProof.byteSize)}
          </Text>
          <Text
            style={{ color: colors.mutedForeground, marginTop: 2, fontSize: 12 }}
            testID={`sauvegardes-create-${createPhase}`}
          >
            {`create:${createPhase}`}
          </Text>
          <Text
            style={{ color: colors.mutedForeground, marginTop: 2, fontSize: 12 }}
            testID={`sauvegardes-validate-${validatePhase}`}
          >
            {`validate:${validatePhase}`}
          </Text>
          <Text
            style={{ color: colors.mutedForeground, marginTop: 2, fontSize: 12 }}
            testID={`sauvegardes-metadata-${metadataPhase}`}
          >
            {`metadata:${metadataPhase}`}
          </Text>
          <Text
            style={{ color: colors.mutedForeground, marginTop: 2, fontSize: 12 }}
            testID={`sauvegardes-export-${exportPhase}`}
          >
            {`export:${exportPhase}`}
          </Text>
          <Text
            style={{ color: colors.mutedForeground, marginTop: 2, fontSize: 12 }}
            testID={`sauvegardes-share-${sharePhase}`}
          >
            {`share:${sharePhase}`}
          </Text>
          <Text
            style={{ color: colors.mutedForeground, marginTop: 2, fontSize: 12 }}
            testID={`sauvegardes-transfer-${transferPhase}`}
          >
            {`transfer:${transferPhase}`}
          </Text>
        </View>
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
          void (async () => {
            const owned = await recoverOwnedBackupForTransfer({
              storage: defaultKeyValueStorage,
            });
            if (!owned) {
              setError(t('backup.noRecoverableFile'));
              return;
            }
            const exported = await transferRecoveredBackup(
              'file',
              owned.artifact,
              owned.ownerId,
            );
            setExportPhase(
              exported.kind === 'saved'
                ? 'saved'
                : exported.kind === 'cancelled'
                  ? 'cancelled'
                  : exported.kind === 'failed'
                    ? 'failed'
                    : 'unavailable',
            );
          })();
        }}
        disabled={busy}
        style={({ pressed }) => [
          styles.secondaryBtn,
          {
            borderColor: colors.border,
            opacity: busy ? 0.5 : pressed ? 0.85 : 1,
          },
        ]}
        testID="sauvegardes-export-last"
      >
        <Text
          style={{
            color: colors.foreground,
            fontFamily: DesignTokens.typography.weightSemiBold,
            textAlign: 'center',
          }}
        >
          {t('backup.exportLast')}
        </Text>
      </Pressable>

      <Pressable
        onPress={() => {
          void (async () => {
            const owned = await recoverOwnedBackupForTransfer({
              storage: defaultKeyValueStorage,
            });
            if (!owned) {
              setError(t('backup.noRecoverableFile'));
              return;
            }
            const shared = await transferRecoveredBackup(
              'share',
              owned.artifact,
              owned.ownerId,
            );
            setSharePhase(
              shared.kind === 'sharedFile'
                ? 'file'
                : shared.kind === 'cancelled'
                  ? 'cancelled'
                  : shared.kind === 'failed'
                    ? 'failed'
                    : 'unavailable',
            );
          })();
        }}
        disabled={busy}
        style={({ pressed }) => [
          styles.secondaryBtn,
          {
            borderColor: colors.border,
            opacity: busy ? 0.5 : pressed ? 0.85 : 1,
          },
        ]}
        testID="sauvegardes-share-last"
      >
        <Text
          style={{
            color: colors.foreground,
            fontFamily: DesignTokens.typography.weightSemiBold,
            textAlign: 'center',
          }}
        >
          {t('backup.shareLast')}
        </Text>
      </Pressable>

      <Pressable
        onPress={() => void onPickRestore()}
        disabled={busy}
        style={({ pressed }) => [
          styles.secondaryBtn,
          {
            borderColor: colors.border,
            opacity: busy ? 0.5 : pressed ? 0.85 : 1,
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

      {syncHeld ? (
        <View
          style={[
            styles.note,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <Text style={{ color: colors.mutedForeground }}>
            {t('backup.syncHoldSuspended')}
          </Text>
          <Pressable
            onPress={() => {
              // Lot 10 — no blind hold release; guided A/B/C lives on Mes données.
              router.push('/mes-donnees');
            }}
            testID="sauvegardes-release-sync"
          >
            <Text style={{ color: colors.primary }}>
              {t('backup.resumeOnMesDonnees')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <View
        style={[
          styles.note,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        <Text style={{ color: colors.mutedForeground }}>
          {t('backup.privacyNote')}
        </Text>
        <Text style={{ color: colors.mutedForeground, marginTop: 6 }}>
          {t('backup.notEncrypted')}
        </Text>
      </View>

      <OpeningChoiceModal
        visible={preview != null}
        title={t('backup.restorePreviewTitle')}
        body={
          preview
            ? [
                t('backup.libraryFolders') +
                  ': ' +
                  t('backup.folderCount', {
                    count: preview.envelope.inventory.libraryFolderCount ?? 0,
                  }),
                t('backup.repertoireFolders') +
                  ': ' +
                  t('backup.folderCount', {
                    count: preview.envelope.inventory.folderCount,
                  }),
                t('backup.openingLines') +
                  ': ' +
                  t('backup.lineCount', {
                    count: preview.envelope.inventory.lineCount,
                  }),
                t('backup.gameCount', {
                  count: preview.envelope.inventory.gameCount,
                }),
                preview.envelope.scoreJournal
                  ? t('backup.scoreRestoreCount', { count: preview.envelope.scoreJournal.events.length })
                  : t('backup.scoreRestoreKeep'),
                t('backup.restoreWarning'),
                preview.accountMismatch
                  ? t(preview.envelope.scoreJournal ? 'backup.scoreAccountMismatch' : 'backup.accountMismatch')
                  : '',
              ]
                .filter(Boolean)
                .join('\n\n')
            : ''
        }
        testID="sauvegardes-restore-modal"
        actions={[
          ...(preview?.accountMismatch && preview.envelope.scoreJournal
            ? []
            : preview?.accountMismatch
            ? [
                {
                  label: t('backup.acceptMismatch'),
                  primary: true as const,
                  testID: 'sauvegardes-restore-accept-mismatch',
                  onPress: () => {
                    void runRestore(true);
                  },
                },
              ]
            : [
                {
                  label: t('backup.restoreConfirm'),
                  primary: true as const,
                  testID: 'sauvegardes-restore-confirm',
                  onPress: () => {
                    void runRestore(false);
                  },
                },
              ]),
          {
            label: t('backup.restoreCancel'),
            testID: 'sauvegardes-restore-cancel',
            onPress: () => {
              setPreview(null);
              setPreviewRaw(null);
            },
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
