import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  LIBRARY_SIZES,
  VC12_PIXEL_RECIPE_SIZES,
  type LibrarySize,
} from '@/lib/storageLab/constants.ts';
import { isStorageLabRuntime, storageLabOfflinePolicy } from '@/lib/storageLab/environment.ts';
import { SCENARIOS, type ScenarioResult } from '@/lib/storageLab/scenarios.ts';
import { FORCED_CLOSE_GUIDE, distinguishFailureKinds } from '@/lib/storageLab/interruptGuide.ts';
import {
  buildConsolidatedReport,
  remainingValidations,
  reportToText,
  type StorageLabReport,
} from '@/lib/storageLab/report.ts';
import { summarizePerf } from '@/lib/storageLab/perfProbe.ts';
import { presentAppDialog } from '@/lib/ui/appDialogStore';
import { exportLabFiles } from '@/lib/storageLab/exportFiles.ts';
import {
  verifyPublishedLabMigration,
  type VerifyPublishedResult,
} from '@/lib/storageLab/verifyPublished.ts';
import { runNativeAutomatedScenarios } from '@/lib/storageLab/nativeRunner.ts';
import {
  readStorageLabGitSha,
  readStorageLabPackage,
  readStorageLabVersionCode,
} from '@/lib/storageLab/buildInfo.ts';
import { readNativeFreeDiskBytes } from '@/lib/storageLab/diskSpace.ts';
import {
  FORCED_CLOSE_SIZE,
  diagnoseForcedCloseStall,
  prepareAndHoldForcedClose,
  readForcedCloseProofs,
  readForcedCloseReport,
  readForcedCloseStatus,
  resumeForcedCloseMigration,
  type ForcedCloseProof,
  type ForcedCloseReport,
  type ForcedCloseStallDiagnosis,
  type ForcedCloseStatus,
} from '@/lib/storageLab/forcedClose.ts';
import {
  readLabSqliteDiagnostics,
  type LabSqliteDiagnostics,
} from '@/lib/storageLab/nativeSession.ts';
import { STORAGE_LAB_DB_NAME } from '@/lib/storageLab/constants.ts';
import {
  runAndroidEnvironmentProbe,
  type EnvProbeReport,
} from '@/lib/storageLab/envProbe.ts';
import {
  requiresLargeVolumeConfirm,
  resolveExactMatrixSizes,
} from '@/lib/storageLab/sizes.ts';
import { evaluateVolumePreflight, VOLUME_BUDGETS } from '@/lib/storageLab/budgets.ts';
import { isMemoryProbeAvailable } from '@/lib/storageLab/memoryProbe.ts';
import {
  appendLabHistory,
  latestEnvFromHistory,
  latestMatrixFromHistory,
  matrixReportsBySizeFromHistory,
  readLabHistory,
  type HistoryEntry,
} from '@/lib/storageLab/history.ts';

const STATUS_COLOR: Record<string, string> = {
  passed: '#1B7F4E',
  failed: '#A12828',
  skipped: '#6B7280',
  not_run: '#9CA3AF',
  needs_manual: '#B45309',
};

function formatBytes(n: number | null): string {
  if (n == null) return 'indisponible';
  if (n < 1024) return `${n} o`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} Ko`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} Mo`;
  return `${(n / 1024 ** 3).toFixed(2)} Go`;
}

function confirmLargeVolume(size: LibrarySize, fr: boolean): Promise<boolean> {
  if (!requiresLargeVolumeConfirm(size)) return Promise.resolve(true);
  const budget = VOLUME_BUDGETS[size];
  return new Promise((resolve) => {
    presentAppDialog({
      title: fr ? `Confirmer ${size} parties` : `Confirm ${size} games`,
      message: fr
        ? `Volume exact testé : ${size}.\nDisque mini : ${formatBytes(budget.minFreeDiskBytes)}.\n${budget.noteFr}\nAucune substitution silencieuse.`
        : `Exact volume tested: ${size}.\nMin disk: ${formatBytes(budget.minFreeDiskBytes)}.\n${budget.noteEn}\nNo silent size substitution.`,
      variant: 'confirm',
      cancelLabel: fr ? 'Annuler' : 'Cancel',
      confirmLabel: fr ? 'Lancer' : 'Run',
      onCancel: () => resolve(false),
      onConfirm: () => resolve(true),
    });
  });
}

export function StorageLabScreen() {
  const [lang, setLang] = useState<'fr' | 'en'>('fr');
  const fr = lang === 'fr';
  const [size, setSize] = useState<LibrarySize>(100);
  const [instrumented, setInstrumented] = useState(true);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<ScenarioResult[] | null>(null);
  const [report, setReport] = useState<StorageLabReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guideStep, setGuideStep] = useState(0);
  const [liveStage, setLiveStage] = useState<string | null>(null);
  const [freeDisk, setFreeDisk] = useState<number | null>(null);
  const [diskAvail, setDiskAvail] = useState<'native' | 'unavailable'>('unavailable');
  const [forced, setForced] = useState<ForcedCloseStatus | null>(null);
  const [forcedReport, setForcedReport] = useState<ForcedCloseReport | null>(null);
  const [envProbe, setEnvProbe] = useState<EnvProbeReport | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [memProbe, setMemProbe] = useState(false);
  const [stall, setStall] = useState<ForcedCloseStallDiagnosis | null>(null);
  const [verifyPub, setVerifyPub] = useState<VerifyPublishedResult | null>(null);
  const [matrixBySize, setMatrixBySize] = useState<Record<string, StorageLabReport>>({});
  const [matrixIsHistorical, setMatrixIsHistorical] = useState(false);
  const [includeJsonExport, setIncludeJsonExport] = useState(false);
  const [holding, setHolding] = useState(false);
  const [holdProof, setHoldProof] = useState<ForcedCloseProof | null>(null);
  const [sqliteDiag, setSqliteDiag] = useState<LabSqliteDiagnostics | null>(null);
  const offline = useMemo(() => storageLabOfflinePolicy(), []);
  const gitSha = useMemo(() => readStorageLabGitSha(), []);
  const pkg = useMemo(() => readStorageLabPackage(), []);
  const versionCode = useMemo(() => readStorageLabVersionCode(), []);
  const exactSizes = useMemo(() => resolveExactMatrixSizes(size), [size]);
  const budget = VOLUME_BUDGETS[size];

  useEffect(() => {
    if (!isStorageLabRuntime()) return;
    setMemProbe(isMemoryProbeAvailable());
    setSqliteDiag(readLabSqliteDiagnostics(STORAGE_LAB_DB_NAME));
    void readNativeFreeDiskBytes().then((d) => {
      setFreeDisk(d.freeBytes);
      setDiskAvail(d.availability);
    });
    // Durable forced-close report first; history must never overwrite a fresher durable op.
    void (async () => {
      try {
        const durableForced = await readForcedCloseReport();
        if (durableForced) setForcedReport(durableForced);
        const d = await diagnoseForcedCloseStall();
        setStall(d);
        setForced(d.status);
        const proofs = await readForcedCloseProofs();
        const last = proofs.length ? proofs[proofs.length - 1]! : null;
        if (last?.postCommitVerified) {
          setHoldProof(last);
        }
      } catch {
        setForced(null);
        setStall(null);
      } finally {
        setSqliteDiag(readLabSqliteDiagnostics(STORAGE_LAB_DB_NAME));
      }
      // History restores matrix/env only; forced_close from history is fallback if no durable.
      try {
        const hist = await readLabHistory();
        setHistory(hist);
        const bySize = matrixReportsBySizeFromHistory(hist);
        setMatrixBySize(bySize);
        const latest = latestMatrixFromHistory(hist);
        if (latest) {
          setReport(latest.report);
          setResults(latest.report.scenarios);
          const sameBinary = latest.gitSha && gitSha && latest.gitSha === gitSha;
          setMatrixIsHistorical(!sameBinary);
        }
        const env = latestEnvFromHistory(hist);
        if (env) setEnvProbe(env);
        setForcedReport((current) => {
          if (current) return current;
          const latestForced = hist.find((h) => h.kind === 'forced_close' && h.forcedClose);
          return latestForced?.forcedClose ?? null;
        });
        setVerifyPub((current) => {
          if (current) return current;
          const latestVerify = hist.find((h) => h.kind === 'verify_published' && h.verifyPublished);
          return latestVerify?.verifyPublished ?? null;
        });
      } catch {
        setHistory([]);
      }
    })();
  }, [gitSha]);

  const remaining = useMemo(
    () => remainingValidations({ matrix: report, matrixBySize, forcedClose: forcedReport, envProbe, currentSha: gitSha, verification: verifyPub }),
    [report, matrixBySize, forcedReport, envProbe, gitSha, verifyPub],
  );

  const runMatrix = useCallback(async () => {
    if (!isStorageLabRuntime()) {
      setError('storage_lab_runtime_required');
      return;
    }
    const confirmed = await confirmLargeVolume(size, fr);
    if (!confirmed) return;

    const disk = await readNativeFreeDiskBytes();
    setFreeDisk(disk.freeBytes);
    setDiskAvail(disk.availability);
    const probeOk = isMemoryProbeAvailable();
    setMemProbe(probeOk);
    const pre = evaluateVolumePreflight({
      size,
      freeDiskBytes: disk.freeBytes,
      memoryProbeAvailable: probeOk,
    });
    if (!pre.ok) {
      setError(`preflight_blocked: ${pre.reasons.join('; ')}`);
      return;
    }

    setBusy(true);
    setError(null);
    setLiveStage(`volume exact=${exactSizes.join(',')} · démarrage`);
    try {
      const out = await runNativeAutomatedScenarios({
        instrumented,
        selectedSize: size,
        sizes: exactSizes,
        onProgress: (p) => {
          const bits = [
            p.phase,
            p.size != null ? `n=${p.size}` : null,
            p.cursor != null ? `cursor=${p.cursor}` : null,
            p.batch != null ? `lot=${p.batch}` : null,
            p.message,
          ].filter(Boolean);
          setLiveStage(bits.join(' · '));
        },
      });
      setResults(out.results);
      setReport(out.report);
      setMatrixIsHistorical(false);
      setMatrixBySize((prev) => ({ ...prev, [String(size)]: out.report }));
      if (out.report.metrics.freeDiskBytes != null) {
        setFreeDisk(out.report.metrics.freeDiskBytes);
        setDiskAvail(
          out.report.metrics.availability.freeDiskBytes === 'native' ? 'native' : 'unavailable',
        );
      }
      const hist = await appendLabHistory({
        kind: 'matrix',
        summary: `matrix n=${size} · ${out.report.scenarios.find((s) => s.id === 'automated_matrix')?.status ?? '?'}`,
        size,
        gitSha,
        report: out.report,
        envProbe: envProbe ?? undefined,
      });
      setHistory(hist);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [size, exactSizes, fr, envProbe, gitSha, instrumented]);

  const runStallDiagnose = useCallback(async () => {
    setError(null);
    try {
      const d = await diagnoseForcedCloseStall();
      setStall(d);
      setForced(d.status);
      setLiveStage(
        d.stalled
          ? `STALL · ${d.reason} · resumeWithoutReset=${d.canResumeWithoutReset} · no concurrent migrate`
          : `ok · ${d.detail}`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const armForcedClose = useCallback(async () => {
    if (busy) return;
    // Never arm a second migration while a stalled armed op needs resume.
    const d = await diagnoseForcedCloseStall({ flagsOnly: true });
    setStall(d);
    if (d.stalled && d.canResumeWithoutReset) {
      setError(
        fr
          ? 'Opération armée bloquée détectée — ne pas relancer Préparer. Utiliser Reprendre (sans reset).'
          : 'Stalled armed operation detected — do not arm again. Use Resume (no reset).',
      );
      setForced(d.status);
      return;
    }
    setBusy(true);
    setError(null);
    setHoldProof(null);
    setVerifyPub(null);
    setLiveStage('prepare… reset SQLite (fermeture handles → delete)');
    try {
      const prepared = await prepareAndHoldForcedClose({
        holdMs: 180_000,
        onStage: (stage, cursor) => { setHolding(false); setLiveStage(`${stage} · cursor=${cursor}`); },
        onProofReady: (proof, status) => {
          setHolding(true);
          setForced(status);
          setHoldProof(proof);
          setLiveStage(
            fr
              ? `PREUVE after_commit ENREGISTRÉE (cursor=${proof.cursor}, op=${proof.operationId ?? '—'}) — forcer l’arrêt de l’app MAINTENANT (armed)`
              : `after_commit PROOF DURABLE (cursor=${proof.cursor}, op=${proof.operationId ?? '—'}) — force-stop the app NOW (armed)`,
          );
        },
      });
      setHoldProof(prepared.proof);
      const statusAfter = await readForcedCloseStatus({ flagsOnly: true });
      setForced(statusAfter);
      if (!prepared.proof.postCommitVerified) {
        setLiveStage(
          fr
            ? 'Hold terminé — pas de preuve after_commit (migration peut être publiée ou annulée)'
            : 'Hold ended — no after_commit proof (migration may be published or aborted)',
        );
      } else if (statusAfter.armed && statusAfter.lastStage === 'after_commit') {
        setLiveStage(
          fr
            ? `Preuve durable active — forcer l’arrêt MAINTENANT (cursor=${prepared.cursor})`
            : `Active durable proof — force-stop NOW (cursor=${prepared.cursor})`,
        );
      } else {
        setLiveStage(
          fr
            ? `Hold terminé — preuve historique conservée (armed=false, cursor=${prepared.cursor}). Ne pas forcer l’arrêt.`
            : `Hold ended — historical proof kept (armed=false, cursor=${prepared.cursor}). Do not force-stop.`,
        );
      }
      setForcedReport(await readForcedCloseReport());
      setStall(await diagnoseForcedCloseStall({ flagsOnly: true }));
    } catch (e) {
      // Full native error — never truncate for the operator.
      setError(e instanceof Error ? e.message : String(e));
      setHoldProof(null);
      setStall(await diagnoseForcedCloseStall({ flagsOnly: true }).catch(() => null));
      setForced(await readForcedCloseStatus({ flagsOnly: true }).catch(() => null));
    } finally {
      setSqliteDiag(readLabSqliteDiagnostics(STORAGE_LAB_DB_NAME));
      setHolding(false);
      setBusy(false);
    }
  }, [fr, busy]);

  const applyForcedResumeResult = useCallback(
    async (out: Awaited<ReturnType<typeof resumeForcedCloseMigration>>) => {
      setLiveStage(
        `resume · ok=${out.resumeOk} kind=${out.resumeKind} backend=${out.backend} games=${out.games} sameOp=${out.sameOperationId} notZero=${out.resumedNotFromZero} physical=${out.physicalInterruptValidated} integrity=${out.integrityAfterReopen?.passed ?? '?'}`,
      );
      setForced(await readForcedCloseStatus());
      const frReport = await readForcedCloseReport();
      setForcedReport(frReport);
      setStall(await diagnoseForcedCloseStall());
      void (await readForcedCloseProofs());
      const passed = out.resumeOk;
      setResults((prev) => {
        const base =
          prev ??
          SCENARIOS.map((s) => ({
            id: s.id,
            status: 'not_run' as const,
            detail: '',
            startedAt: null,
            endedAt: null,
          }));
        return base.map((r) =>
          r.id === 'resume_after_forced_close'
            ? {
                ...r,
                status: passed ? 'passed' : 'failed',
                detail: `ok=${out.resumeOk} kind=${out.resumeKind} backend=${out.backend} games=${out.games} op=${out.operationId} cursorResume=${out.resumeStartCursor} pre=${out.preInterruptCursor} sameOp=${out.sameOperationId} notZero=${out.resumedNotFromZero} physical=${out.physicalInterruptValidated} noDup=${out.noDuplication} proofs=${out.preInterruptProofs.length} reopen=${out.integrityAfterReopen?.detail ?? 'n/a'}${out.error ? ` err=${out.error}` : ''}`,
                endedAt: new Date().toISOString(),
                execution: 'manual',
                outcomeKind: 'manual',
                artifacts: {
                  sourceDigest: out.digests.source,
                  targetDigest: out.digests.target,
                  backend: out.backend,
                  games: out.games,
                },
              }
            : r,
        );
      });
      if (frReport) {
        const hist = await appendLabHistory({
          kind: 'forced_close',
          summary: `force-stop resume · ${passed ? 'ok' : 'FAIL'} · kind=${out.resumeKind}`,
          gitSha,
          forcedClose: frReport,
          report: report ?? undefined,
          envProbe: envProbe ?? undefined,
        });
        setHistory(hist);
      }
    },
    [report, envProbe, gitSha],
  );

  const resumeForced = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await resumeForcedCloseMigration({
        onStage: (stage, cursor) => setLiveStage(`${stage} · cursor=${cursor}`),
      });
      await applyForcedResumeResult(out);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [applyForcedResumeResult]);

  const resumeForcedWithHold = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await resumeForcedCloseMigration({
        holdAt: 'after_commit',
        holdMs: 180_000,
        onProofReady: (proof, status) => {
          setHolding(true);
          setForced(status);
          setHoldProof(proof);
        },
        onStage: (stage, cursor) => {
          setHolding(false);
          setLiveStage(`resume+hold · ${stage} · cursor=${cursor}`);
        },
      });
      await applyForcedResumeResult(out);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setHolding(false);
      setBusy(false);
    }
  }, [applyForcedResumeResult]);

  const runEnvProbe = useCallback(async () => {
    if (!isStorageLabRuntime()) {
      setError('storage_lab_runtime_required');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const out = await runAndroidEnvironmentProbe();
      setEnvProbe(out);
      setMemProbe(isMemoryProbeAvailable());
      const hist = await appendLabHistory({
        kind: 'env_probe',
        summary: `env ${out.passed ? 'passed' : 'failed'} · sha=${out.api.backend}`,
        envProbe: out,
      });
      setHistory(hist);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const runVerifyPublished = useCallback(async () => {
    if (!isStorageLabRuntime()) {
      setError('storage_lab_runtime_required');
      return;
    }
    setBusy(true);
    setError(null);
    setLiveStage('verify published…');
    try {
      const out = { ...await verifyPublishedLabMigration(), gitSha, versionCode };
      setVerifyPub(out);
      setLiveStage(
        `verify · ${out.passed ? 'passed' : 'FAILED'} · ${out.integrity.detail}`,
      );
      const hist = await appendLabHistory({
        kind: 'verify_published',
        summary: `verify published · ${out.passed ? 'passed' : 'failed'}`,
        gitSha,
        verifyPublished: out,
      });
      setHistory(hist);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [gitSha, versionCode]);

  const shareReport = useCallback(async () => {
    // Durable report wins over in-memory (may be stale after relaunch / history).
    const durableFc = await readForcedCloseReport().catch(() => null);
    const fc = durableFc ?? forcedReport;
    const proofs = await readForcedCloseProofs().catch(() => []);
    if (fc && !forcedReport) setForcedReport(fc);
    if (!envProbe && !report && !fc && !verifyPub && !proofs.length && !holdProof) return;
    const consolidated = buildConsolidatedReport({
      gitSha,
      versionCode,
      environment: envProbe,
      matrix: report,
      matrixBySize,
      matrixIsHistorical,
      interruptionHistory: history.flatMap(h => h.kind === 'forced_close' && h.forcedClose
        ? [{ savedAt: h.savedAt, resumeGitSha: h.gitSha ?? null, report: h.forcedClose }] : []),
      forcedClose: fc,
      verifyPublished: verifyPub,
    });
    try {
      const exported = await exportLabFiles({
        versionCode,
        gitSha,
        consolidated,
        proofs,
        holdProof,
        share: includeJsonExport ? 'consolidated_json' : 'summary_txt',
      });
      setLiveStage(
        fr
          ? `Export fichier: ${exported.detail} · ${exported.files.length} fichiers · share=${exported.shareMethod}`
          : `File export: ${exported.detail} · ${exported.files.length} files · share=${exported.shareMethod}`,
      );
      if (!exported.ok) {
        setError(
          fr
            ? `Export incomplet: ${exported.detail}`
            : `Incomplete export: ${exported.detail}`,
        );
      }
      await appendLabHistory({
        kind: 'consolidated',
        summary: `export fichiers · ${exported.files.length} · remaining=${consolidated.remainingValidations.length}`,
        gitSha,
        report: report ?? undefined,
        envProbe: envProbe ?? undefined,
        forcedClose: fc ?? undefined,
        verifyPublished: verifyPub ?? undefined,
      }).then(setHistory);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [
    report,
    envProbe,
    forcedReport,
    holdProof,
    history,
    gitSha,
    versionCode,
    matrixBySize,
    matrixIsHistorical,
    verifyPub,
    includeJsonExport,
    fr,
  ]);

  if (!isStorageLabRuntime()) {
    return (
      <View style={styles.block}>
        <Text style={styles.title}>Storage Lab inactive</Text>
        <Text style={styles.body}>
          EXPO_PUBLIC_APP_CLIENT must be storagelab. Distributed clients are refused.
        </Text>
      </View>
    );
  }

  const kinds = distinguishFailureKinds();

  return (
    <ScrollView contentContainerStyle={styles.page} testID="storage-lab-screen">
      <Text accessibilityRole="header" style={styles.title}>
        AnyChess Storage Lab
      </Text>
      <Text style={styles.body}>
        {fr
          ? 'Laboratoire hors ligne, données synthétiques uniquement. Aucun compte réel, aucun Supabase.'
          : 'Offline lab, synthetic data only. No real accounts, no Supabase.'}
      </Text>
      <Text style={styles.meta} selectable>
        {pkg} · vc={versionCode ?? '?'} · git={gitSha ?? 'indisponible'}
      </Text>
      <Text style={styles.meta}>
        supabase={String(!offline.supabaseDisabled)} · sync={String(!offline.cloudSyncDisabled)} ·
        disque={diskAvail}:{formatBytes(freeDisk)}
      </Text>
      <Text style={memProbe ? styles.ok : styles.warn}>
        {memProbe
          ? fr
            ? 'Sonde PSS Android liée — pic observé (pas un max absolu garanti).'
            : 'Android PSS probe linked — observed peak (not a guaranteed absolute max).'
          : fr
            ? 'PSS Android indisponible — la recette mémoire reste en échec / non exécutée.'
            : 'Android PSS unavailable — memory recipe stays failed / not run.'}
      </Text>

      <Pressable onPress={() => setLang(fr ? 'en' : 'fr')} style={styles.btnSecondary}>
        <Text style={styles.btnText}>{fr ? 'English' : 'Français'}</Text>
      </Pressable>

      <Text style={styles.section}>{fr ? 'Taille de bibliothèque' : 'Library size'}</Text>
      <View style={styles.row}>
        {LIBRARY_SIZES.map((n) => (
          <Pressable
            key={n}
            onPress={() => setSize(n)}
            style={[styles.chip, size === n && styles.chipOn]}
          >
            <Text style={[styles.chipText, size === n && styles.chipTextOn]}>{n}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.ok} testID="storage-lab-tested-volume">
        {fr ? 'Volume réellement testé : ' : 'Volume actually tested: '}
        {exactSizes.join(', ')}
      </Text>
      <Text style={styles.meta}>
        {fr ? budget.noteFr : budget.noteEn} · min disque={formatBytes(budget.minFreeDiskBytes)}
        {budget.requireMemoryProbe
          ? fr
            ? ' · PSS obligatoire'
            : ' · PSS required'
          : ''}
      </Text>
      {requiresLargeVolumeConfirm(size) ? (
        <Text style={styles.warn}>
          {fr
            ? 'Confirmation requise avant lancement — aucune substitution silencieuse de taille.'
            : 'Confirmation required before launch — no silent size substitution.'}
        </Text>
      ) : null}

      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => void runEnvProbe()}
        style={[styles.btnSecondary, busy && styles.btnDisabled]}
        testID="storage-lab-env-probe"
      >
        <Text style={styles.btnText}>
          {fr ? 'Vérifier l’environnement Android' : 'Check Android environment'}
        </Text>
      </Pressable>
      {envProbe ? (
        <View style={styles.card} testID="storage-lab-env-probe-result">
          <Text
            style={[
              styles.status,
              { color: envProbe.passed ? STATUS_COLOR.passed : STATUS_COLOR.failed },
            ]}
          >
            {envProbe.passed ? 'passed' : 'failed'}
          </Text>
          <Text style={styles.cardTitle}>SHA backend={envProbe.api.backend}</Text>
          {envProbe.checks.map((c) => (
            <Text key={c.id} style={styles.body} selectable>
              [{c.status}] {c.id} — {c.detail}
            </Text>
          ))}
        </View>
      ) : null}

      <Pressable accessibilityRole="switch" accessibilityState={{ checked: instrumented }}
        disabled={busy} style={styles.btnSecondary} onPress={() => setInstrumented(v => !v)}>
        <Text style={styles.btnText}>PerfProbe {instrumented ? 'ON' : 'OFF'}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => void runMatrix()}
        style={[styles.btn, busy && styles.btnDisabled]}
        testID="storage-lab-run-matrix"
      >
        {busy ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={styles.btnText}>
            {fr
              ? `Lancer la matrice (n=${size})`
              : `Run automated matrix (n=${size})`}
          </Text>
        )}
      </Pressable>
      <Text style={styles.meta}>
        {fr
          ? `Recette Pixel vc13 recommandée: ${VC12_PIXEL_RECIPE_SIZES.join(' puis ')} (éviter 10k/50k avant analyse).`
          : `Recommended Pixel vc13 recipe: ${VC12_PIXEL_RECIPE_SIZES.join(' then ')} (avoid 10k/50k before analysis).`}
      </Text>
      <View style={styles.row}>
        {VC12_PIXEL_RECIPE_SIZES.map((n) => (
          <Pressable
            key={`recipe-${n}`}
            disabled={busy}
            onPress={() => setSize(n)}
            style={[styles.chip, size === n && styles.chipOn]}
            testID={`storage-lab-recipe-${n}`}
          >
            <Text style={[styles.chipText, size === n && styles.chipTextOn]}>
              {fr ? `Recette ${n}` : `Recipe ${n}`}
            </Text>
          </Pressable>
        ))}
      </View>

      {error ? (
        <Text style={styles.fail} selectable>
          {error}
        </Text>
      ) : null}
      {liveStage ? (
        <Text style={styles.meta} selectable testID="storage-lab-progress">
          {liveStage}
        </Text>
      ) : null}

      {report?.metrics.androidPss ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>
            {fr ? 'Mémoire (pic observé)' : 'Memory (observed peak)'}
          </Text>
          <Text style={styles.body} selectable>
            before={report.metrics.androidPss.beforePssKb ?? '—'} KiB · after=
            {report.metrics.androidPss.afterPssKb ?? '—'} KiB · peak=
            {report.metrics.androidPss.observedPeakPssKb ?? '—'} KiB · samples=
            {report.metrics.androidPss.sampleCount} · demandé=
            {report.metrics.androidPss.intervalMs ?? '—'} ms · observé=
            {report.metrics.androidPss.observedIntervalMs ?? '—'} ms · missed≈
            {report.metrics.androidPss.missedSampleEstimate ?? '—'}
          </Text>
          <Text style={styles.meta}>{report.metrics.androidPss.note}</Text>
        </View>
      ) : null}

      {report?.perf?.enabled ? (
        <View style={styles.card} testID="storage-lab-perf">
          <Text style={styles.cardTitle}>
            {fr ? 'Perf instrumentée' : 'Instrumented perf'}
          </Text>
          <Text style={styles.body} selectable>
            {(() => {
              const s = summarizePerf(report.perf!);
              return `total=${report.perf!.totalInclusiveMs.toFixed(0)}ms · copy=${s.copyExclusiveMs.toFixed(0)}ms · verify=${s.verifyExclusiveMs.toFixed(0)}ms · SHA×${s.sha256Calls} · INSERT×${s.sqliteInsertCalls} · SELECT×${s.sqliteSelectCalls} · instr=${report.perf!.instrumentationMs.toFixed(1)}ms`;
            })()}
          </Text>
          {summarizePerf(report.perf).top.slice(0, 6).map((t) => (
            <Text key={t.category} style={styles.meta} selectable>
              {t.category}: {t.exclusiveMs.toFixed(0)} ms · {t.calls} · avg {t.avgMs.toFixed(2)} ms
            </Text>
          ))}
          <Text style={styles.meta}>
            SQLite db={report.metrics.sqliteFileBytes ?? '—'} wal={report.metrics.walBytes ?? '—'} shm=
            {report.metrics.shmBytes ?? '—'} · integrity={report.sqlite.integrityCheck ?? '—'} fk=
            {report.sqlite.foreignKeyCheckCount ?? '—'}
          </Text>
        </View>
      ) : null}

      <Pressable
        disabled={busy}
        onPress={() => void runVerifyPublished()}
        style={[styles.btnSecondary, busy && styles.btnDisabled]}
        testID="storage-lab-verify-published"
      >
        <Text style={styles.btnText}>
          {fr
            ? 'Vérifier la migration publiée (sans reset)'
            : 'Verify published migration (no reset)'}
        </Text>
      </Pressable>
      {verifyPub ? (
        <View style={styles.card} testID="storage-lab-verify-published-result">
          <Text
            style={[
              styles.status,
              { color: verifyPub.passed ? STATUS_COLOR.passed : STATUS_COLOR.failed },
            ]}
          >
            {verifyPub.passed ? 'passed' : 'failed'}
          </Text>
          <Text style={styles.cardTitle}>
            {fr ? 'Vérification indépendante' : 'Independent verify'} · gen=
            {verifyPub.published.generation ?? '—'}
          </Text>
          <Text style={styles.body} selectable>
            {verifyPub.integrity.detail}
          </Text>
          <Text style={styles.meta}>
            db={verifyPub.sqliteFiles.dbBytes ?? '—'} wal={verifyPub.sqliteFiles.walBytes ?? '—'} shm=
            {verifyPub.sqliteFiles.shmBytes ?? '—'}
          </Text>
        </View>
      ) : null}

      {report ? (
        <Text style={styles.meta}>
          {matrixIsHistorical
            ? fr
              ? 'Matrice affichée : historique (autre binaire ou session antérieure)'
              : 'Shown matrix: historical (other binary / prior session)'
            : fr
              ? 'Matrice affichée : session du binaire actuel'
              : 'Shown matrix: current binary session'}
          {Object.keys(matrixBySize).length
            ? ` · volumes=[${Object.keys(matrixBySize).join(',')}]`
            : ''}
        </Text>
      ) : null}

      <Text style={styles.section}>{fr ? 'Scénarios' : 'Scenarios'}</Text>
      <Text style={styles.meta}>
        {fr
          ? 'Moteur isolé (synthetic) vs interruption physique manuelle — pas d’intégration consommateurs produit.'
          : 'Isolated engine (synthetic) vs manual physical interrupt — not live product-consumer integration.'}
      </Text>
      {(
        results ??
        SCENARIOS.map(
          (s): ScenarioResult => ({
            id: s.id,
            status: 'not_run',
            detail: '',
            startedAt: null,
            endedAt: null,
          }),
        )
      ).map((r) => (
        <View
          key={r.runKey ?? `${r.id}-${r.size ?? 'x'}-${r.startedAt ?? ''}`}
          style={styles.card}
        >
          <Text style={[styles.status, { color: STATUS_COLOR[r.status] ?? '#000' }]}>
            {r.status}
          </Text>
          <Text style={styles.cardTitle}>
            {r.id}
            {r.size != null ? ` · n=${r.size}` : ''}
            {r.execution ? ` · ${r.execution}` : ''}
          </Text>
          {r.detail ? (
            <Text style={styles.body} selectable>
              {r.detail}
            </Text>
          ) : null}
        </View>
      ))}

      <Text style={styles.section}>
        {fr ? 'Interruption manuelle (fermeture forcée)' : 'Manual interrupt (force-stop)'}
      </Text>
      <Text style={styles.body}>
        {fr
          ? `Physique · KV AsyncStorage · ${FORCED_CLOSE_SIZE} parties · distinct de disk_full simulé`
          : `Physical · AsyncStorage KV · ${FORCED_CLOSE_SIZE} games · distinct from simulated disk_full`}
      </Text>
      {stall?.stalled ? (
        <View style={styles.card} testID="storage-lab-stall">
          <Text style={[styles.status, { color: STATUS_COLOR.failed }]}>stall</Text>
          <Text style={styles.cardTitle}>
            {fr ? 'Blocage détecté (pas de 2ᵉ migration)' : 'Stall detected (no 2nd migration)'}
          </Text>
          <Text style={styles.body} selectable>
            {stall.reason}
          </Text>
          <Text style={styles.meta} selectable>
            {stall.detail}
          </Text>
          <Text style={styles.ok}>
            {stall.canResumeWithoutReset
              ? fr
                ? 'Reprendre sans reset — journal préservé.'
                : 'Resume without reset — journal preserved.'
              : fr
                ? 'Reprise sans reset non recommandée.'
                : 'Resume without reset not recommended.'}
          </Text>
        </View>
      ) : null}
      <Pressable
        disabled={busy}
        onPress={() => void runStallDiagnose()}
        style={[styles.btnSecondary, busy && styles.btnDisabled]}
        testID="storage-lab-diagnose-stall"
      >
        <Text style={styles.btnText}>
          {fr ? 'Diagnostiquer le blocage (sans migrer)' : 'Diagnose stall (no migrate)'}
        </Text>
      </Pressable>
      {FORCED_CLOSE_GUIDE.map((step, i) => (
        <Pressable
          key={step.id}
          onPress={() => setGuideStep(i)}
          style={[styles.card, guideStep === i && styles.cardOn]}
        >
          <Text style={styles.cardTitle}>
            {i + 1}. {fr ? step.titleFr : step.titleEn}
          </Text>
        </Pressable>
      ))}
      <Pressable
        disabled={busy}
        onPress={() => void armForcedClose()}
        style={[styles.btn, busy && styles.btnDisabled]}
        testID="storage-lab-arm-forced-close"
      >
        <Text style={styles.btnText}>
          {fr
            ? '1–2. Préparer et tenir après after_commit'
            : '1–2. Prepare and hold after after_commit'}
        </Text>
      </Pressable>
      <Pressable
        disabled={busy}
        onPress={() => void resumeForced()}
        style={[styles.btnSecondary, busy && styles.btnDisabled]}
        testID="storage-lab-resume-forced-close"
      >
        <Text style={styles.btnText}>
          {fr ? '4. Reprendre la migration' : '4. Resume migration'}
        </Text>
      </Pressable>
      <Pressable
        disabled={busy}
        onPress={() => void resumeForcedWithHold()}
        style={[styles.btnSecondary, busy && styles.btnDisabled]}
        testID="storage-lab-resume-forced-hold"
      >
        <Text style={styles.btnText}>
          {fr
            ? '4b. Reprendre + hold (interruptions successives)'
            : '4b. Resume + hold (successive interrupts)'}
        </Text>
      </Pressable>
      {holding && holdProof?.postCommitVerified &&
      forced?.armed === true &&
      forced.lastStage === 'after_commit' ? (
        <View style={styles.card} testID="storage-lab-proof-ready">
          <Text style={[styles.status, { color: STATUS_COLOR.passed }]}>
            {fr ? 'preuve after_commit active (armed)' : 'active after_commit proof (armed)'}
          </Text>
          <Text style={styles.cardTitle}>
            {fr
              ? 'Vous pouvez forcer l’arrêt de l’application MAINTENANT'
              : 'You may force-stop the application NOW'}
          </Text>
          <Text style={styles.body} selectable>
            cursor={holdProof.cursor} · op={holdProof.operationId ?? '—'} · interrupt=
            {holdProof.interruptIndex} · {holdProof.capturedAt}
          </Text>
        </View>
      ) : holdProof?.postCommitVerified ? (
        <View style={styles.card} testID="storage-lab-proof-historical">
          <Text style={[styles.status, { color: STATUS_COLOR.needs_manual }]}>
            {forced?.backend === 'sqlite_v1'
              ? fr
                ? 'migration publiée — preuve historique'
                : 'published migration — historical proof'
              : fr
                ? 'preuve after_commit historique (armed=false)'
                : 'historical after_commit proof (armed=false)'}
          </Text>
          <Text style={styles.cardTitle}>
            {fr
              ? 'Ne pas forcer l’arrêt — aucune opération active'
              : 'Do not force-stop — no active operation'}
          </Text>
          <Text style={styles.body} selectable>
            cursor={holdProof.cursor} · op={holdProof.operationId ?? '—'} · interrupt=
            {holdProof.interruptIndex} · {holdProof.capturedAt}
          </Text>
        </View>
      ) : null}
      {forced ? (
        <Text style={styles.meta} selectable>
          armed={String(forced.armed)} stage={forced.lastStage ?? '—'} cursor=
          {forced.lastCursor ?? '—'} op={forced.operationId ?? '—'} interrupts=
          {forced.interruptCount} backend={forced.backend ?? '—'} games=
          {forced.games ?? '—'}
        </Text>
      ) : null}
      {sqliteDiag ? (
        <Text style={styles.meta} selectable testID="storage-lab-sqlite-diag">
          sqlite[{sqliteDiag.dbName}] handles={sqliteDiag.activeHandles} · log=
          {sqliteDiag.log.slice(-4).map((e) => `${e.event}:${e.connectionId ?? e.detail ?? ''}`).join(' | ') || '—'}
        </Text>
      ) : null}
      {forcedReport?.lastResume ? (
        <Text style={styles.meta} selectable>
          resumeProof sameOp={String(forcedReport.lastResume.sameOperationId)} notZero=
          {String(forcedReport.lastResume.resumedNotFromZero)} noDup=
          {String(forcedReport.lastResume.noDuplication)}
        </Text>
      ) : null}
      <Text style={styles.body}>{kinds.note}</Text>
      <Text style={styles.meta}>
        {fr ? 'Simulé : ' : 'Simulated: '}
        {kinds.simulated.join(' · ')}
      </Text>
      <Text style={styles.meta}>
        {fr ? 'Physique : ' : 'Physical: '}
        {kinds.physical.join(' · ')}
      </Text>

      <Text style={styles.section}>
        {fr ? 'Validations restantes' : 'Remaining validations'}
      </Text>
      {remaining.length === 0 ? (
        <Text style={styles.ok}>
          {fr ? 'Dossier lab complet (côté appareil).' : 'Lab dossier complete (device-side).'}
        </Text>
      ) : (
        remaining.map((r) => (
          <Text key={r} style={styles.warn}>
            • {r}
          </Text>
        ))
      )}

      <Text style={styles.section}>{fr ? 'Historique' : 'History'}</Text>
      {history.length === 0 ? (
        <Text style={styles.meta}>{fr ? 'Aucun résultat persisté.' : 'No persisted results.'}</Text>
      ) : (
        history.slice(0, 8).map((h) => (
          <Text key={h.id} style={styles.meta} selectable>
            {h.savedAt.slice(0, 19)} · {h.kind} · {h.summary}
          </Text>
        ))
      )}

      <Pressable
        onPress={() => setIncludeJsonExport((v) => !v)}
        style={styles.chip}
        testID="storage-lab-toggle-json"
      >
        <Text style={styles.chipText}>
          {includeJsonExport
            ? fr
              ? 'Export : synthétique + JSON'
              : 'Export: summary + JSON'
            : fr
              ? 'Export : synthétique court'
              : 'Export: short summary'}
        </Text>
      </Pressable>
      <Pressable
        disabled={!report && !envProbe && !forcedReport && !verifyPub}
        onPress={() => void shareReport()}
        style={[
          styles.btnSecondary,
          !report && !envProbe && !forcedReport && !verifyPub && styles.btnDisabled,
        ]}
        testID="storage-lab-share-report"
      >
        <Text style={styles.btnText}>
          {fr
            ? `Exporter le rapport consolidé (vc${versionCode ?? '?'})`
            : `Export consolidated report (vc${versionCode ?? '?'})`}
        </Text>
      </Pressable>
      {report ? (
        <Text style={styles.meta} selectable>
          {reportToText(report).slice(0, 280)}…
        </Text>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 20, paddingBottom: 48, backgroundColor: '#F3F4F6', gap: 10 },
  block: { flex: 1, justifyContent: 'center', padding: 24 },
  title: { fontSize: 22, fontWeight: '700', color: '#0B1728' },
  section: { marginTop: 16, fontSize: 16, fontWeight: '700', color: '#0B1728' },
  body: { fontSize: 14, color: '#374151', lineHeight: 20 },
  meta: { fontSize: 12, color: '#6B7280' },
  warn: { fontSize: 12, color: '#B45309', fontWeight: '600' },
  ok: { fontSize: 12, color: '#1B7F4E', fontWeight: '600' },
  fail: { color: '#A12828', fontSize: 13 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#E5E7EB',
  },
  chipOn: { backgroundColor: '#0B1728' },
  chipText: { color: '#111827', fontWeight: '600' },
  chipTextOn: { color: '#fff' },
  btn: {
    marginTop: 8,
    backgroundColor: '#0B1728',
    padding: 14,
    borderRadius: 10,
    alignItems: 'center',
  },
  btnSecondary: {
    marginTop: 8,
    backgroundColor: '#1F2937',
    padding: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  btnDisabled: { opacity: 0.5 },
  btnText: { color: '#fff', fontWeight: '600' },
  card: {
    backgroundColor: '#fff',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  cardOn: { borderColor: '#0B1728' },
  cardTitle: { fontWeight: '600', color: '#111827' },
  status: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase' },
});
