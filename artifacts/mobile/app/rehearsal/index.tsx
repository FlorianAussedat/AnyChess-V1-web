/**
 * Isolated product-rehearsal console — only meaningful when
 * `isProductRehearsalRuntime()` is true.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Constants from 'expo-constants';
import { Stack, useRouter } from 'expo-router';
import { isProductRehearsalRuntime } from '@/lib/gameLibrary/sqlite/productRehearsalRuntime.ts';
import {
  ensureProductRehearsalSession,
  getProductRehearsalPort,
  readRehearsalRestoreDiagnostics,
  reloadRehearsalFixture,
} from '@/lib/gameLibrary/sqlite/productRehearsalSession.ts';
import { RehearsalIdentityCard } from '@/components/rehearsal/RehearsalIdentityCard';
import { REHEARSAL_FIXTURE_SIZES } from '@/lib/gameLibrary/sqlite/productRehearsalFixtures.ts';
import {
  armPhysicalBreakpoint,
  buildAnonymizedRehearsalReport,
  clearPhysicalBreakpoint,
  getArmedPhysicalBreakpoint,
  listPhysicalFrontiers,
  rememberConsoleSnapshot,
  type PhysicalFrontier,
  verifyIndependentlyAfterReopen,
  rememberVerify,
} from '@/lib/gameLibrary/sqlite/physicalRehearsal.ts';
import { exportAndShareRehearsalReport } from '@/lib/gameLibrary/sqlite/exportRehearsalReport.ts';
import { getActiveGameLibraryStore } from '@/lib/gameLibrary/activeLibraryStore.ts';
import { getCombinedBusyLock } from '@/lib/storage/storageCoordination.ts';
import { copyToClipboard } from '@/lib/clipboard';
import { readNativeFreeDiskBytes } from '@/lib/storageLab/diskSpace.ts';
import {
  readRehearsalBuildIdentity,
  type RehearsalBuildIdentity,
} from '@/lib/gameLibrary/sqlite/rehearsalBuildIdentity.ts';

type Status = {
  variant: string;
  packageName: string;
  gitSha: string;
  identity: RehearsalBuildIdentity | null;
  generation: string | null;
  gameCount: number | null;
  folderCount: number | null;
  backend: string | null;
  /** Durable SQLite barrier reason from the latest live Verify sample. */
  barrier: string;
  barrierDetail: string | null;
  barrierReasonFr: string;
  barrierRecoverable: boolean | null;
  recoveryState: string;
  recoveryDetail: string;
  restorePhase: string | null;
  restoreCursor: number | null;
  /** Process-local exclusive lock only — not durable restore_intent. */
  busy: string | null;
  restorePending: boolean | null;
  writableBlocked: boolean | null;
  handleExpired: boolean | null;
  verifyCapturedAtIso: string | null;
  armed: string | null;
  importJournal: string | null;
  integrityOk: boolean | null;
  freeDiskBytes: number | null;
  lastMs: number | null;
  message: string;
  sessionError: string | null;
};

export default function RehearsalConsoleScreen() {
  const router = useRouter();
  const allowed = isProductRehearsalRuntime();
  const [busy, setBusy] = useState(false);
  const [identity, setIdentity] = useState<RehearsalBuildIdentity | null>(null);
  const [identityReady, setIdentityReady] = useState(false);
  const identityRef = useRef<RehearsalBuildIdentity | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [reportJson, setReportJson] = useState<string>('');

  const rememberIdentity = useCallback((next: RehearsalBuildIdentity | null) => {
    if (next) {
      identityRef.current = next;
      setIdentity(next);
      setIdentityReady(true);
      return next;
    }
    setIdentityReady(true);
    return identityRef.current;
  }, []);

  const refresh = useCallback(async () => {
    const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>;
    let identity: RehearsalBuildIdentity | null = identityRef.current;
    try {
      identity = rememberIdentity(await readRehearsalBuildIdentity());
    } catch {
      identity = rememberIdentity(null);
    }
    const store = getActiveGameLibraryStore();
    let gameCount: number | null = null;
    let folderCount: number | null = null;
    let generation: string | null = null;
    let backend: string | null = null;
    try {
      const snap = await store.getSnapshot();
      gameCount = snap.games.length;
      folderCount = snap.folders.length;
    } catch {
      /* store may still be historical before attach */
    }
    const port = getProductRehearsalPort();
    let integrityOk: boolean | null = null;
    let durableBarrier = 'none';
    let barrierDetail: string | null = null;
    let barrierReasonFr = 'aucune barrière durable observée';
    let barrierRecoverable: boolean | null = null;
    let restorePending: boolean | null = null;
    let writableBlocked: boolean | null = null;
    let handleExpired: boolean | null = null;
    let verifyCapturedAtIso: string | null = null;
    const restoreDiag = await readRehearsalRestoreDiagnostics(port);
    const recovery = restoreDiag.recovery;
    let importJournal: string | null = null;
    if (port) {
      try {
        const { readOpenImportJournal } = await import(
          '@/lib/gameLibrary/sqlite/importRecovery.ts'
        );
        const { importJournalLabel } = await import(
          '@/lib/gameLibrary/sqlite/importJournalCut.ts'
        );
        const journal = await port.db.withTransaction((tx) =>
          readOpenImportJournal(tx, port.owner),
        );
        if (journal) {
          importJournal = importJournalLabel(journal.generation, journal.cursor, journal.total);
        }
      } catch {
        importJournal = null;
      }
    }
    if (port) {
      try {
        const verify = await verifyIndependentlyAfterReopen(port.db, port.owner);
        rememberVerify(verify);
        generation = verify.generation;
        backend = verify.backend;
        integrityOk = verify.integrityOk;
        durableBarrier = verify.barrier.reason;
        barrierDetail = verify.barrier.detail ?? null;
        barrierReasonFr = verify.barrier.reasonFr;
        barrierRecoverable = verify.barrier.recoverable;
        restorePending = verify.restorePending;
        writableBlocked = verify.writableBlocked;
        handleExpired = verify.handleExpired;
        verifyCapturedAtIso = verify.capturedAtIso;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/sqlite_handle_expired/i.test(message)) {
          handleExpired = true;
          writableBlocked = true;
          integrityOk = false;
          durableBarrier = 'sqlite_handle_expired';
          barrierReasonFr = 'Le handle SQLite est périmé.';
          barrierRecoverable = true;
        }
      }
    }
    if (restorePending == null && restoreDiag.pending != null) {
      restorePending = restoreDiag.pending;
    }
    let freeDiskBytes: number | null = null;
    try {
      const disk = await readNativeFreeDiskBytes();
      freeDiskBytes = typeof disk.freeBytes === 'number' ? disk.freeBytes : null;
    } catch {
      freeDiskBytes = null;
    }
    const lock = getCombinedBusyLock();
    const ready =
      integrityOk === true &&
      restorePending !== true &&
      writableBlocked !== true &&
      handleExpired !== true &&
      !lock;
    const next: Status = {
      variant: String(extra.anychessVariant ?? 'unknown'),
      packageName: Constants.expoConfig?.android?.package ?? 'unknown',
      gitSha: String(identity?.jsGitSha ?? extra.gitSha ?? 'local'),
      identity,
      generation,
      gameCount,
      folderCount,
      backend,
      barrier: durableBarrier,
      barrierDetail,
      barrierReasonFr,
      barrierRecoverable,
      recoveryState: recovery.state,
      recoveryDetail: restoreDiag.pending
        ? restoreDiag.detail
        : recovery.detail,
      restorePhase: restoreDiag.phase,
      restoreCursor: restoreDiag.cursor,
      busy: lock?.kind ?? null,
      restorePending,
      writableBlocked,
      handleExpired,
      verifyCapturedAtIso,
      armed: getArmedPhysicalBreakpoint()?.frontier ?? null,
      importJournal,
      integrityOk,
      freeDiskBytes,
      lastMs: null,
      sessionError: null,
      message: ready
        ? 'Prêt'
        : handleExpired
          ? 'Handle SQLite périmé'
          : restorePending
            ? 'Restauration en attente'
            : writableBlocked
              ? 'Écriture bloquée'
              : lock
                ? `Busy: ${lock.kind}`
                : 'État à vérifier',
    };
    setStatus(next);
    const snap = {
      variant: next.variant,
      packageName: next.packageName,
      gitSha: next.gitSha,
      versionCode: next.identity?.nativeVersionCode ??
        (typeof Constants.expoConfig?.android?.versionCode === 'number'
          ? Constants.expoConfig.android.versionCode
          : null),
      nativeVersionCode: next.identity?.nativeVersionCode ?? null,
      nativeGitSha: next.identity?.nativeGitSha ?? null,
      jsGitSha: next.identity?.jsGitSha ?? next.gitSha,
      jsBundleSha256Packed: next.identity?.jsBundleSha256Packed ?? null,
      jsBundleSha256Executed: next.identity?.jsBundleSha256Executed ?? null,
      bundleOrigin: next.identity?.bundleOrigin ?? null,
      bundleOriginDetail: next.identity?.bundleOriginDetail ?? null,
      identityMismatch: next.identity?.identityMismatch ?? null,
      generation: next.generation,
      gameCount: next.gameCount,
      folderCount: next.folderCount,
      backend: next.backend,
      barrier: next.barrier,
      barrierDetail: next.barrierDetail,
      barrierReasonFr: next.barrierReasonFr,
      barrierRecoverable: next.barrierRecoverable,
      recoveryState: next.recoveryState,
      recoveryDetail: next.recoveryDetail,
      restorePhase: next.restorePhase,
      restoreCursor: next.restoreCursor,
      busy: next.busy,
      restorePending: next.restorePending,
      writableBlocked: next.writableBlocked,
      handleExpired: next.handleExpired,
      verifyCapturedAtIso: next.verifyCapturedAtIso,
      armed: next.armed,
      integrityOk: next.integrityOk,
      freeDiskBytes: next.freeDiskBytes,
      lastMs: next.lastMs,
      message: next.message,
    };
    rememberConsoleSnapshot(snap);
    // Do not embed the full report JSON in the ScrollView on every refresh —
    // the blob pushed Maestro past footer results (scenario E). Export still
    // materializes a preview below.
  }, [rememberIdentity]);

  useEffect(() => {
    if (!allowed) return;
    void (async () => {
      try {
        rememberIdentity(await readRehearsalBuildIdentity());
      } catch {
        rememberIdentity(null);
      }
      const shown = identityRef.current;
      try {
        await ensureProductRehearsalSession();
        await refresh();
      } catch (error) {
        const sessionError = error instanceof Error ? error.message : String(error);
        let barrier = 'session_error';
        let barrierDetail: string | null = null;
        let barrierReasonFr = 'L’attachement de session a échoué.';
        let barrierRecoverable: boolean | null = null;
        let restorePending: boolean | null = null;
        let writableBlocked: boolean | null = null;
        let handleExpired: boolean | null = null;
        let integrityOk: boolean | null = null;
        let generation: string | null = null;
        let backend: string | null = null;
        let verifyCapturedAtIso: string | null = null;
        const restoreDiag = await readRehearsalRestoreDiagnostics(getProductRehearsalPort());
        try {
          const { getOpeningsSqliteDb } = await import('@/lib/openingsSqlite/openingsDbSingleton');
          const db = await getOpeningsSqliteDb();
          const verify = await verifyIndependentlyAfterReopen(db, 'guest');
          rememberVerify(verify);
          barrier = verify.barrier.reason;
          barrierDetail = verify.barrier.detail ?? null;
          barrierReasonFr = verify.barrier.reasonFr;
          barrierRecoverable = verify.barrier.recoverable;
          restorePending = verify.restorePending;
          writableBlocked = verify.writableBlocked;
          handleExpired = verify.handleExpired;
          integrityOk = verify.integrityOk;
          generation = verify.generation;
          backend = verify.backend;
          verifyCapturedAtIso = verify.capturedAtIso;
        } catch {
          barrier = 'session_error';
        }
        if (restorePending == null && restoreDiag.pending != null) {
          restorePending = restoreDiag.pending;
        }
        setStatus({
          variant: 'rehearsal',
          packageName: Constants.expoConfig?.android?.package ?? 'unknown',
          gitSha: String(shown?.jsGitSha ?? Constants.expoConfig?.extra?.gitSha ?? 'local'),
          identity: shown,
          generation,
          gameCount: null,
          folderCount: null,
          backend,
          barrier,
          barrierDetail,
          barrierReasonFr,
          barrierRecoverable,
          recoveryState: restoreDiag.recovery.state,
          recoveryDetail: restoreDiag.pending ? restoreDiag.detail : restoreDiag.recovery.detail,
          restorePhase: restoreDiag.phase,
          restoreCursor: restoreDiag.cursor,
          busy: null,
          restorePending,
          writableBlocked,
          handleExpired,
          verifyCapturedAtIso,
          armed: null,
          importJournal: null,
          integrityOk,
          freeDiskBytes: null,
          lastMs: null,
          sessionError,
          message: sessionError,
        });
      }
    })();
  }, [allowed, refresh, rememberIdentity]);

  const run = async (label: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    const started = Date.now();
    try {
      await fn();
      await refresh();
      setStatus((prev) =>
        prev
          ? { ...prev, lastMs: Date.now() - started, message: `${label} OK` }
          : prev,
      );
    } catch (error) {
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              lastMs: Date.now() - started,
              message: `${label}: ${error instanceof Error ? error.message : String(error)}`,
            }
          : prev,
      );
    } finally {
      setBusy(false);
    }
  };

  if (!allowed) {
    return (
      <View style={styles.block}>
        <Stack.Screen options={{ title: 'Recette' }} />
        <Text style={styles.blockTitle}>Console réservée à Storage Rehearsal</Text>
        <Pressable onPress={() => router.back()} style={styles.btn}>
          <Text style={styles.btnText}>Retour</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.root} testID="rehearsal-console-shell">
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        testID="rehearsal-console"
      >
      <Stack.Screen options={{ title: 'Console recette' }} />
      <Text style={styles.hero} testID="rehearsal-console-title">
        Recette — données synthétiques
      </Text>
      <Text style={styles.lead}>
        Package isolé. Aucun compte réel. Aucune synchro. Les parcours utilisent les écrans
        AnyChess.
      </Text>

      <RehearsalIdentityCard identity={identity} />
      {!identityReady ? (
        <Text style={styles.hint}>Lecture de l’identité native et JS…</Text>
      ) : null}

      {status ? (
        <View style={styles.card} testID="rehearsal-console-status">
          <Row label="Variante" value={status.variant} />
          <Row label="Package" value={status.packageName} />
          <Row label="SHA" value={status.gitSha} />
          <View testID={`rehearsal-backend-${status.backend ?? 'none'}`}>
            <Row label="Backend" value={status.backend ?? '—'} />
          </View>
          <View testID={`rehearsal-generation-${status.generation ? 'set' : 'none'}`}>
            <Row label="Génération" value={status.generation ?? '—'} />
          </View>
          <View testID={`rehearsal-games-${status.gameCount == null ? 'na' : status.gameCount}`}>
            <Row label="Parties" value={status.gameCount == null ? '—' : String(status.gameCount)} />
          </View>
          <View testID={`rehearsal-folders-${status.folderCount == null ? 'na' : status.folderCount}`}>
            <Row
              label="Dossiers"
              value={status.folderCount == null ? '—' : String(status.folderCount)}
            />
          </View>
          <View
            testID={`rehearsal-integrity-${
              status.integrityOk == null ? 'na' : status.integrityOk ? 'ok' : 'ko'
            }`}
          >
            <Row
              label="Intégrité"
              value={status.integrityOk == null ? '—' : status.integrityOk ? 'ok' : 'ko'}
            />
          </View>
          <View testID={`rehearsal-barrier-${status.barrier}`}>
            <Row label="Barrière durable" value={status.barrier} />
          </View>
          <Row label="Détail barrière" value={status.barrierDetail ?? 'aucun'} />
          <Row label="Barrière (libellé)" value={status.barrierReasonFr} />
          <Row
            label="Barrière récupérable"
            value={
              status.barrierRecoverable == null
                ? '—'
                : status.barrierRecoverable
                  ? 'oui, reprise possible'
                  : 'non'
            }
          />
          <View testID={`rehearsal-recovery-${status.recoveryState}`}>
            <Row label="Récupération" value={status.recoveryState} />
          </View>
          <Row label="Détail récupération" value={status.recoveryDetail} />
          <Row
            label="Phase restauration"
            value={
              status.restorePhase == null
                ? status.restorePending
                  ? 'en attente, phase illisible'
                  : 'aucune'
                : status.restorePhase
            }
          />
          <Row
            label="Curseur restauration"
            value={status.restoreCursor == null ? '—' : String(status.restoreCursor)}
          />
          <View testID={`rehearsal-session-error-${status.sessionError ? 'set' : 'none'}`}>
            <Row label="Erreur de session" value={status.sessionError ?? 'aucune'} />
          </View>
          <View testID={`rehearsal-busy-${status.busy ?? 'none'}`}>
            <Row label="Verrou process" value={status.busy ?? 'aucun'} />
          </View>
          <View
            testID={`rehearsal-restore-pending-${
              status.restorePending == null ? 'na' : status.restorePending ? 'yes' : 'no'
            }`}
          >
            <Row
              label="Restore pending"
              value={
                status.restorePending == null ? '—' : status.restorePending ? 'oui' : 'non'
              }
            />
          </View>
          <View
            testID={`rehearsal-writable-${
              status.writableBlocked == null
                ? 'na'
                : status.writableBlocked
                  ? 'blocked'
                  : 'ok'
            }`}
          >
            <Row
              label="Écriture"
              value={
                status.writableBlocked == null
                  ? '—'
                  : status.writableBlocked
                    ? 'bloquée'
                    : 'ok'
              }
            />
          </View>
          <View
            testID={`rehearsal-handle-${
              status.handleExpired == null ? 'na' : status.handleExpired ? 'expired' : 'live'
            }`}
          >
            <Row
              label="Handle SQLite"
              value={
                status.handleExpired == null
                  ? '—'
                  : status.handleExpired
                    ? 'périmé'
                    : 'vivant'
              }
            />
          </View>
          <View testID={`rehearsal-armed-${status.armed ?? 'none'}`}>
            <Row label="Breakpoint" value={status.armed ?? 'aucun'} />
          </View>
          <View
            testID={
              status.importJournal
                ? 'rehearsal-import-journal-open'
                : 'rehearsal-import-journal-idle'
            }
          >
            <Row label="Journal import" value={status.importJournal ?? 'aucun'} />
          </View>
          <Row
            label="Disque libre"
            value={
              status.freeDiskBytes == null
                ? '—'
                : `${(status.freeDiskBytes / (1024 * 1024)).toFixed(1)} Mo`
            }
          />
          <Row label="Dernière durée" value={status.lastMs == null ? '—' : `${status.lastMs} ms`} />
          <Text style={styles.message} testID="rehearsal-console-message">
            {status.message}
          </Text>
        </View>
      ) : (
        <>
          <ActivityIndicator color="#E8B84A" />
          <Text style={styles.hint}>
            Attachement du stockage en cours. L’identité ci-dessus ne dépend pas de cet attachement.
          </Text>
        </>
      )}

      <Text style={styles.section}>Jeux synthétiques</Text>
      <View style={styles.rowBtns}>
        {REHEARSAL_FIXTURE_SIZES.map((size) => (
          <Pressable
            key={size}
            disabled={busy}
            style={styles.btn}
            testID={`rehearsal-fixture-${size}`}
            onPress={() =>
              void run(`Fixture ${size}`, async () => {
                await reloadRehearsalFixture(size);
              })
            }
          >
            <Text style={styles.btnText}>{size}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.section}>Parcours produit</Text>
      <Pressable
        style={styles.btn}
        testID="rehearsal-open-library"
        onPress={() => router.push('/parties')}
      >
        <Text style={styles.btnText}>Bibliothèque / dossiers</Text>
      </Pressable>
      <Pressable
        style={styles.btn}
        testID="rehearsal-open-preferences"
        onPress={() => router.push('/parametres')}
      >
        <Text style={styles.btnText}>Préférences</Text>
      </Pressable>
      <Pressable
        style={styles.btn}
        testID="rehearsal-open-analyzer"
        onPress={() => router.push('/parties/analyzer')}
      >
        <Text style={styles.btnText}>Analyseur</Text>
      </Pressable>
      <Pressable
        style={styles.btn}
        testID="rehearsal-open-sauvegardes"
        onPress={() => router.push('/sauvegardes')}
      >
        <Text style={styles.btnText}>Sauvegardes personnelles</Text>
      </Pressable>
      <Pressable
        style={styles.btn}
        disabled={busy}
        testID="rehearsal-recover-restore"
        onPress={() =>
          void run('Récupération restauration', async () => {
            await ensureProductRehearsalSession();
          })
        }
      >
        <Text style={styles.btnText}>Reprendre ou abandonner la restauration</Text>
      </Pressable>
      <Pressable
        style={styles.btn}
        testID="rehearsal-open-openings"
        onPress={() => router.push('/openings')}
      >
        <Text style={styles.btnText}>Ouvertures / score</Text>
      </Pressable>
      <Pressable
        disabled={busy}
        style={styles.btnSecondary}
        testID="rehearsal-backup-meta"
        onPress={() =>
          void run('Backup personnel', async () => {
            const port = getProductRehearsalPort();
            if (!port) throw new Error('port_missing');
            const { workspaceBackup } = await import(
              '@/lib/gameLibrary/sqlite/workspaceRecovery.ts'
            );
            const backup = await workspaceBackup(port);
            await copyToClipboard(
              JSON.stringify(
                {
                  kind: 'anychess.rehearsal.personal-backup.meta.v1',
                  generation: backup.generation,
                  epoch: backup.epoch,
                  bytes: backup.fileText.length,
                  note: 'Métadonnées seules — le contenu reste local à l’appareil.',
                },
                null,
                2,
              ),
            );
          })
        }
      >
        <Text style={styles.btnText}>Sauvegarde personnelle (méta)</Text>
      </Pressable>
      <Pressable
        disabled={busy}
        style={styles.btn}
        testID="rehearsal-personal-anychess"
        onPress={() =>
          void run('Personal .anychess', async () => {
            const port = getProductRehearsalPort();
            if (!port) throw new Error('port_missing');
            const library = getActiveGameLibraryStore();
            const marker = `CI-AnyChess-${Date.now()}`;
            const beforeSnap = await library.getSnapshot();
            const targetId = beforeSnap.games[0]?.id;
            if (!targetId) throw new Error('no_games');
            await library.renameGame(targetId, marker);

            const { createPersonalBackup } = await import(
              '@/lib/personalBackup/createBackup.ts'
            );
            const created = await createPersonalBackup({ includeScore: true });
            if (!created.fileText.includes('anychess') && created.fileText.length < 80) {
              throw new Error('anychess_file_empty');
            }
            if (created.envelope.inventory.gameCount < 1) {
              throw new Error('anychess_inventory_empty');
            }

            // Drift after export, then restore the real file (not fixture reload).
            await library.renameGame(targetId, 'CI-Drift-Should-Revert');
            const { workspaceBackup, prepareWorkspaceRestore, resumeWorkspaceRestore } =
              await import('@/lib/gameLibrary/sqlite/workspaceRecovery.ts');
            const safety = await workspaceBackup(port);
            const {
              clearProductRehearsalSession,
              ensureProductRehearsalSession,
            } = await import('@/lib/gameLibrary/sqlite/productRehearsalSession.ts');
            clearProductRehearsalSession();
            await prepareWorkspaceRestore(port, created.fileText, safety);
            await resumeWorkspaceRestore(port);
            await ensureProductRehearsalSession();

            const after = getActiveGameLibraryStore();
            const restored = await after.getGame(targetId);
            if (restored?.displayName !== marker) {
              throw new Error(
                `anychess_restore_mismatch:${restored?.displayName ?? 'missing'}`,
              );
            }
            const verify = await verifyIndependentlyAfterReopen(port.db, port.owner);
            rememberVerify(verify);
            if (verify.handleExpired || verify.restorePending || !verify.integrityOk) {
              throw new Error(
                `post_restore_verify:${verify.handleExpired}:${verify.restorePending}:${verify.integrityOk}`,
              );
            }
          })
        }
      >
        <Text style={styles.btnText}>Créer + restaurer .anychess (preuve)</Text>
      </Pressable>
      <Pressable
        disabled={busy}
        style={styles.btnSecondary}
        testID="rehearsal-restore-fixture"
        onPress={() =>
          void run('Restore round-trip', async () => {
            const port = getProductRehearsalPort();
            if (!port) throw new Error('port_missing');
            const size = status?.gameCount && status.gameCount > 0 ? status.gameCount : 100;
            await reloadRehearsalFixture(size);
          })
        }
      >
        <Text style={styles.btnText}>Restauration (même fixture)</Text>
      </Pressable>

      <Text style={styles.section}>Points d’interruption physiques</Text>
      <Text style={styles.hint}>
        Armer une frontière, lancer une restauration ou une édition, puis forcer l’arrêt Android
        (Paramètres système → Applications → Storage Rehearsal → Forcer l’arrêt).
      </Text>
      <View style={styles.rowBtns}>
        {listPhysicalFrontiers().map((frontier) => (
          <Pressable
            key={frontier}
            disabled={busy}
            style={styles.chip}
            testID={`rehearsal-arm-${frontier}`}
            onPress={() =>
              void run(`Arm ${frontier}`, async () => {
                armPhysicalBreakpoint(frontier as PhysicalFrontier);
              })
            }
          >
            <Text style={styles.chipText}>{frontier}</Text>
          </Pressable>
        ))}
      </View>
      <Pressable
        disabled={busy}
        style={styles.btnSecondary}
        testID="rehearsal-clear-breakpoint"
        onPress={() =>
          void run('Clear breakpoint', async () => {
            clearPhysicalBreakpoint();
          })
        }
      >
        <Text style={styles.btnText}>Désarmer</Text>
      </Pressable>

      <Text style={styles.section}>Journal d’importation</Text>
      <Text style={styles.hint}>
        Coupe déterministe après le premier lot. Le journal reste import.journal.*. Ce n’est pas la
        frontière de restauration after_prepare, et ce n’est pas un arrêt du processus.
      </Text>
      <Pressable
        disabled={busy}
        style={styles.btnSecondary}
        testID="rehearsal-arm-import-journal"
        onPress={() =>
          void run('Arm import journal', async () => {
            const { armImportJournalCut } = await import(
              '@/lib/gameLibrary/sqlite/importJournalCut.ts'
            );
            armImportJournalCut();
          })
        }
      >
        <Text style={styles.btnText}>Armer la coupe du journal</Text>
      </Pressable>
      <Pressable
        disabled={busy}
        style={styles.btn}
        testID="rehearsal-import-nine-h"
        onPress={() =>
          void run('Import journal H', async () => {
            const library = getActiveGameLibraryStore();
            const { rehearsalImportGames } = await import(
              '@/lib/gameLibrary/sqlite/importJournalCut.ts'
            );
            await library.addGames(rehearsalImportGames('rehearsal-h'));
          })
        }
      >
        <Text style={styles.btnText}>Importer 9 parties H</Text>
      </Pressable>
      <Pressable
        disabled={busy}
        style={styles.btn}
        testID="rehearsal-import-nine-i"
        onPress={() =>
          void run('Import journal I', async () => {
            const library = getActiveGameLibraryStore();
            const { rehearsalImportGames } = await import(
              '@/lib/gameLibrary/sqlite/importJournalCut.ts'
            );
            await library.addGames(rehearsalImportGames('rehearsal-i'));
          })
        }
      >
        <Text style={styles.btnText}>Importer 9 parties I</Text>
      </Pressable>
      <Pressable
        disabled={busy}
        style={styles.btn}
        testID="rehearsal-import-nine-j"
        onPress={() =>
          void run('Import journal J', async () => {
            const library = getActiveGameLibraryStore();
            const { rehearsalImportGames } = await import(
              '@/lib/gameLibrary/sqlite/importJournalCut.ts'
            );
            await library.addGames(rehearsalImportGames('rehearsal-j'));
          })
        }
      >
        <Text style={styles.btnText}>Importer 9 parties J</Text>
      </Pressable>
      <Pressable
        disabled={busy}
        style={styles.btnSecondary}
        testID="rehearsal-read-import-journal"
        onPress={() =>
          void run('Journal import', async () => {
            const port = getProductRehearsalPort();
            if (!port) throw new Error('port_missing');
            const { readOpenImportJournal } = await import(
              '@/lib/gameLibrary/sqlite/importRecovery.ts'
            );
            const journal = await port.db.withTransaction((tx) =>
              readOpenImportJournal(tx, port.owner),
            );
            if (!journal) throw new Error('import_journal_absent');
          })
        }
      >
        <Text style={styles.btnText}>Lire le journal d’importation</Text>
      </Pressable>
      <Pressable
        disabled={busy}
        style={styles.btn}
        testID="rehearsal-resume-import-journal"
        onPress={() =>
          void run('Reprise import', async () => {
            const port = getProductRehearsalPort();
            if (!port) throw new Error('port_missing');
            const { resumeInterruptedImport } = await import(
              '@/lib/gameLibrary/sqlite/importRecovery.ts'
            );
            await resumeInterruptedImport(port);
            await ensureProductRehearsalSession();
          })
        }
      >
        <Text style={styles.btnText}>Reprendre l’import interrompu</Text>
      </Pressable>
      <Pressable
        disabled={busy}
        style={styles.btnSecondary}
        testID="rehearsal-verify-import-j-eight"
        onPress={() =>
          void run('Huit parties J', async () => {
            const library = getActiveGameLibraryStore();
            for (let index = 0; index < 8; index += 1) {
              const id = `rehearsal-j-${index}`;
              const game = await library.getGame(id);
              if (game?.id !== id) throw new Error(`j_game_missing:${id}`);
            }
            if (await library.getGame('rehearsal-j-8')) throw new Error('j_ninth_present');
          })
        }
      >
        <Text style={styles.btnText}>Vérifier les 8 parties J</Text>
      </Pressable>
      <Pressable
        disabled={busy}
        style={styles.btnSecondary}
        testID="rehearsal-backup-import-j-eight"
        onPress={() =>
          void run('Sauvegarde huit parties J', async () => {
            const port = getProductRehearsalPort();
            if (!port) throw new Error('port_missing');
            const { workspaceBackup } = await import(
              '@/lib/gameLibrary/sqlite/workspaceRecovery.ts'
            );
            const { decodeAndValidateBackup } = await import(
              '@/lib/personalBackup/format.ts'
            );
            const { sourceKey } = await import(
              '@/lib/gameLibrary/sqlite/migrationSource.ts'
            );
            const backup = await workspaceBackup(port);
            const decoded = await decodeAndValidateBackup(backup.fileText);
            if (!decoded.ok) throw new Error('j_backup_invalid');
            const library = decoded.envelope.docs[sourceKey];
            if (typeof library !== 'string') throw new Error('j_backup_library_missing');
            const doc = JSON.parse(library) as { games: Array<{ id: string }> };
            const ids = new Set(doc.games.map((game) => game.id));
            for (let index = 0; index < 8; index += 1) {
              const id = `rehearsal-j-${index}`;
              if (!ids.has(id)) throw new Error(`j_backup_missing:${id}`);
            }
            if (ids.has('rehearsal-j-8')) throw new Error('j_backup_ninth_present');
          })
        }
      >
        <Text style={styles.btnText}>Sauvegarder les 8 parties J</Text>
      </Pressable>

      <Text style={styles.section}>Vérification / rapport</Text>
      <Pressable
        disabled={busy}
        style={styles.btn}
        testID="rehearsal-verify"
        onPress={() =>
          void run('Verify', async () => {
            let port = getProductRehearsalPort();
            if (!port) {
              const { reattachProductRehearsalPort } = await import(
                '@/lib/gameLibrary/sqlite/productRehearsalSession.ts'
              );
              port = await reattachProductRehearsalPort();
            }
            const verify = await verifyIndependentlyAfterReopen(port.db, port.owner);
            rememberVerify(verify);
          })
        }
      >
        <Text style={styles.btnText}>Vérifier après réouverture</Text>
      </Pressable>
      <Pressable
        disabled={busy || !status}
        style={styles.btnSecondary}
        testID="rehearsal-copy-report"
        onPress={() => {
          if (!status) return;
          const snap = {
            variant: status.variant,
            packageName: status.packageName,
            gitSha: status.gitSha,
            versionCode: status.identity?.nativeVersionCode ??
              (typeof Constants.expoConfig?.android?.versionCode === 'number'
                ? Constants.expoConfig.android.versionCode
                : null),
            nativeVersionCode: status.identity?.nativeVersionCode ?? null,
            nativeGitSha: status.identity?.nativeGitSha ?? null,
            jsGitSha: status.identity?.jsGitSha ?? status.gitSha,
            jsBundleSha256Packed: status.identity?.jsBundleSha256Packed ?? null,
            jsBundleSha256Executed: status.identity?.jsBundleSha256Executed ?? null,
            bundleOrigin: status.identity?.bundleOrigin ?? null,
            bundleOriginDetail: status.identity?.bundleOriginDetail ?? null,
            identityMismatch: status.identity?.identityMismatch ?? null,
            generation: status.generation,
            gameCount: status.gameCount,
            folderCount: status.folderCount,
            backend: status.backend,
            barrier: status.barrier,
            barrierDetail: status.barrierDetail,
            barrierReasonFr: status.barrierReasonFr,
            barrierRecoverable: status.barrierRecoverable,
            recoveryState: status.recoveryState,
            recoveryDetail: status.recoveryDetail,
            restorePhase: status.restorePhase,
            restoreCursor: status.restoreCursor,
            busy: status.busy,
            restorePending: status.restorePending,
            writableBlocked: status.writableBlocked,
            handleExpired: status.handleExpired,
            verifyCapturedAtIso: status.verifyCapturedAtIso,
            armed: status.armed,
            integrityOk: status.integrityOk,
            freeDiskBytes: status.freeDiskBytes,
            lastMs: status.lastMs,
            message: status.message,
          };
          const report = buildAnonymizedRehearsalReport(snap);
          const text = JSON.stringify(report, null, 2);
          setReportJson(text);
          void copyToClipboard(text);
        }}
      >
        <Text style={styles.btnText}>Copier le rapport anonymisé</Text>
      </Pressable>
      <Pressable
        disabled={busy || !reportJson}
        style={styles.btn}
        testID="rehearsal-export-report"
        onPress={() =>
          void run('Export rapport', async () => {
            const snap = status
              ? {
                  variant: status.variant,
                  packageName: status.packageName,
                  gitSha: status.gitSha,
                  versionCode: status.identity?.nativeVersionCode ??
                    (typeof Constants.expoConfig?.android?.versionCode === 'number'
                      ? Constants.expoConfig.android.versionCode
                      : null),
                  nativeVersionCode: status.identity?.nativeVersionCode ?? null,
                  nativeGitSha: status.identity?.nativeGitSha ?? null,
                  jsGitSha: status.identity?.jsGitSha ?? status.gitSha,
                  jsBundleSha256Packed: status.identity?.jsBundleSha256Packed ?? null,
                  jsBundleSha256Executed: status.identity?.jsBundleSha256Executed ?? null,
                  bundleOrigin: status.identity?.bundleOrigin ?? null,
                  bundleOriginDetail: status.identity?.bundleOriginDetail ?? null,
                  identityMismatch: status.identity?.identityMismatch ?? null,
                  generation: status.generation,
                  gameCount: status.gameCount,
                  folderCount: status.folderCount,
                  backend: status.backend,
                  barrier: status.barrier,
                  barrierDetail: status.barrierDetail,
                  barrierReasonFr: status.barrierReasonFr,
                  barrierRecoverable: status.barrierRecoverable,
                  recoveryState: status.recoveryState,
                  recoveryDetail: status.recoveryDetail,
                  restorePhase: status.restorePhase,
                  restoreCursor: status.restoreCursor,
                  busy: status.busy,
                  restorePending: status.restorePending,
                  writableBlocked: status.writableBlocked,
                  handleExpired: status.handleExpired,
                  verifyCapturedAtIso: status.verifyCapturedAtIso,
                  armed: status.armed,
                  integrityOk: status.integrityOk,
                  freeDiskBytes: status.freeDiskBytes,
                  lastMs: status.lastMs,
                  message: status.message,
                }
              : null;
            rememberConsoleSnapshot(snap);
            const report = buildAnonymizedRehearsalReport(snap);
            setReportJson(JSON.stringify(report, null, 2));
            const exported = await exportAndShareRehearsalReport(report, {
              copyFallback: async (text) => {
                await copyToClipboard(text);
              },
            });
            if (!exported.ok) throw new Error(exported.detail);
          })
        }
      >
        <Text style={styles.btnText}>Exporter / partager le rapport</Text>
      </Pressable>
      {!!reportJson && <Text style={styles.report}>{reportJson}</Text>}

      <Text style={styles.limit}>
        Au démarrage, une restauration en attente est reprise si le plan se vérifie encore ; sinon
        l’abandon n’a lieu qu’après vérification de la génération active. Aucun reset silencieux.
        L’état affiché est celui observé, jamais une conservation supposée.
      </Text>
      </ScrollView>
      {/* Sticky footer: always on-screen for Maestro (scroll position cannot hide it). */}
      <View style={styles.stickyFooter} testID="rehearsal-sticky-footer">
        {status ? (
          <>
            <Text style={styles.message} testID="rehearsal-last-result">
              {status.message}
            </Text>
            <View style={styles.stickyChips}>
              <View testID={`rehearsal-footer-backend-${status.backend ?? 'none'}`}>
                <Text style={styles.stickyChipText}>{status.backend ?? '—'}</Text>
              </View>
              <View
                testID={`rehearsal-footer-games-${status.gameCount == null ? 'na' : status.gameCount}`}
              >
                <Text style={styles.stickyChipText}>
                  {status.gameCount == null ? '—' : `${status.gameCount} parties`}
                </Text>
              </View>
              <View
                testID={`rehearsal-footer-handle-${
                  status.handleExpired == null ? 'na' : status.handleExpired ? 'expired' : 'live'
                }`}
              >
                <Text style={styles.stickyChipText}>
                  {status.handleExpired == null
                    ? 'handle?'
                    : status.handleExpired
                      ? 'handle périmé'
                      : 'handle ok'}
                </Text>
              </View>
              <View
                testID={`rehearsal-footer-restore-pending-${
                  status.restorePending == null ? 'na' : status.restorePending ? 'yes' : 'no'
                }`}
              >
                <Text style={styles.stickyChipText}>
                  {status.restorePending ? 'restore oui' : 'restore non'}
                </Text>
              </View>
              <View
                testID={`rehearsal-footer-writable-${
                  status.writableBlocked == null
                    ? 'na'
                    : status.writableBlocked
                      ? 'blocked'
                      : 'ok'
                }`}
              >
                <Text style={styles.stickyChipText}>
                  {status.writableBlocked ? 'écriture bloquée' : 'écriture ok'}
                </Text>
              </View>
              <View
                testID={
                  status.importJournal
                    ? 'rehearsal-footer-import-journal-open'
                    : 'rehearsal-footer-import-journal-idle'
                }
              >
                <Text style={styles.stickyChipText}>
                  {status.importJournal ?? 'import idle'}
                </Text>
              </View>
            </View>
          </>
        ) : (
          <Text style={styles.message}>…</Text>
        )}
      </View>
    </View>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value} selectable>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0B1728' },
  scroll: { flex: 1 },
  content: { padding: 16, gap: 10, paddingBottom: 24 },
  stickyFooter: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(232,184,74,0.35)',
    backgroundColor: '#0B1728',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 12,
    gap: 6,
  },
  stickyChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  stickyChipText: { color: 'rgba(255,247,232,0.85)', fontSize: 11 },
  hero: { color: '#FFF7E8', fontSize: 22, fontWeight: '700' },
  lead: { color: 'rgba(255,247,232,0.8)', fontSize: 14, lineHeight: 20 },
  section: {
    color: '#E8B84A',
    fontSize: 15,
    fontWeight: '700',
    marginTop: 12,
  },
  hint: { color: 'rgba(255,255,255,0.7)', fontSize: 12, lineHeight: 18 },
  card: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 10,
    padding: 12,
    gap: 6,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  label: { color: 'rgba(255,255,255,0.55)', fontSize: 12 },
  value: { color: '#fff', fontSize: 12, flexShrink: 1, textAlign: 'right' },
  message: { color: '#E8B84A', marginTop: 0, fontSize: 13 },
  rowBtns: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  btn: {
    backgroundColor: '#E8B84A',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  btnSecondary: {
    backgroundColor: 'rgba(232,184,74,0.2)',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  btnText: { color: '#0B1728', fontWeight: '700' },
  chip: {
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  chipText: { color: '#fff', fontSize: 11 },
  report: {
    color: 'rgba(255,255,255,0.65)',
    fontSize: 10,
    fontFamily: 'monospace',
  },
  limit: {
    color: 'rgba(255,255,255,0.55)',
    fontSize: 12,
    lineHeight: 18,
    marginTop: 16,
  },
  block: {
    flex: 1,
    backgroundColor: '#0B1728',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 16,
  },
  blockTitle: { color: '#fff', fontSize: 16, textAlign: 'center' },
});
