import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { LIBRARY_SIZES, type LibrarySize } from '@/lib/storageLab/constants.ts';
import { isStorageLabRuntime, storageLabOfflinePolicy } from '@/lib/storageLab/environment.ts';
import { SCENARIOS, type ScenarioResult } from '@/lib/storageLab/scenarios.ts';
import { FORCED_CLOSE_GUIDE, distinguishFailureKinds } from '@/lib/storageLab/interruptGuide.ts';
import {
  reportToJson,
  reportToText,
  type StorageLabReport,
} from '@/lib/storageLab/report.ts';
import { runNativeAutomatedScenarios } from '@/lib/storageLab/nativeRunner.ts';
import {
  readStorageLabGitSha,
  readStorageLabPackage,
  readStorageLabVersionCode,
} from '@/lib/storageLab/buildInfo.ts';
import { readNativeFreeDiskBytes } from '@/lib/storageLab/diskSpace.ts';
import {
  FORCED_CLOSE_SIZE,
  prepareAndHoldForcedClose,
  readForcedCloseStatus,
  resumeForcedCloseMigration,
  type ForcedCloseStatus,
} from '@/lib/storageLab/forcedClose.ts';
import {
  envProbeToText,
  runAndroidEnvironmentProbe,
  type EnvProbeReport,
} from '@/lib/storageLab/envProbe.ts';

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

export function StorageLabScreen() {
  const [lang, setLang] = useState<'fr' | 'en'>('fr');
  const fr = lang === 'fr';
  const [size, setSize] = useState<LibrarySize>(100);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<ScenarioResult[] | null>(null);
  const [report, setReport] = useState<StorageLabReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guideStep, setGuideStep] = useState(0);
  const [liveStage, setLiveStage] = useState<string | null>(null);
  const [freeDisk, setFreeDisk] = useState<number | null>(null);
  const [diskAvail, setDiskAvail] = useState<'native' | 'unavailable'>('unavailable');
  const [forced, setForced] = useState<ForcedCloseStatus | null>(null);
  const [envProbe, setEnvProbe] = useState<EnvProbeReport | null>(null);
  const offline = useMemo(() => storageLabOfflinePolicy(), []);
  const gitSha = useMemo(() => readStorageLabGitSha(), []);
  const pkg = useMemo(() => readStorageLabPackage(), []);
  const versionCode = useMemo(() => readStorageLabVersionCode(), []);

  useEffect(() => {
    if (!isStorageLabRuntime()) return;
    void readNativeFreeDiskBytes().then((d) => {
      setFreeDisk(d.freeBytes);
      setDiskAvail(d.availability);
    });
    void readForcedCloseStatus()
      .then(setForced)
      .catch(() => setForced(null));
  }, []);

  const runMatrix = useCallback(async () => {
    if (!isStorageLabRuntime()) {
      setError('storage_lab_runtime_required');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const out = await runNativeAutomatedScenarios({
        // Avoid duplicating size 0 when the chip is 0; keep 0+N otherwise.
        sizes: size >= 1000 ? [0, 100] : size === 0 ? [0] : [0, size],
      });
      setResults(out.results);
      setReport(out.report);
      if (out.report.metrics.freeDiskBytes != null) {
        setFreeDisk(out.report.metrics.freeDiskBytes);
        setDiskAvail(
          out.report.metrics.availability.freeDiskBytes === 'native' ? 'native' : 'unavailable',
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [size]);

  const armForcedClose = useCallback(async () => {
    setBusy(true);
    setError(null);
    setLiveStage('prepare…');
    try {
      await prepareAndHoldForcedClose({
        holdMs: 180_000,
        onStage: (stage, cursor) => setLiveStage(`${stage} · cursor=${cursor}`),
      });
      setLiveStage('hold ended without force-stop — migration may have finished');
      setForced(await readForcedCloseStatus());
    } catch (e) {
      // Force-stop kills the process; on relaunch this catch may never run.
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const resumeForced = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await resumeForcedCloseMigration({
        onStage: (stage, cursor) => setLiveStage(`${stage} · cursor=${cursor}`),
      });
      setLiveStage(
        `resume done · backend=${out.backend} games=${out.games} integrity=${out.integrityCheck}`,
      );
      setForced(await readForcedCloseStatus());
      setResults((prev) => {
        const base = prev ?? SCENARIOS.map((s) => ({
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
                status:
                  out.backend === 'sqlite_v1' &&
                  out.games === FORCED_CLOSE_SIZE &&
                  out.integrityCheck === 'ok' &&
                  out.digests.source &&
                  out.digests.target
                    ? 'passed'
                    : 'failed',
                detail: `backend=${out.backend} games=${out.games} integrity=${out.integrityCheck}`,
                endedAt: new Date().toISOString(),
              }
            : r,
        );
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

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
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const shareReport = useCallback(async () => {
    const parts: string[] = [];
    if (envProbe) {
      parts.push(envProbeToText(envProbe));
      parts.push('--- ENV JSON ---');
      parts.push(JSON.stringify(envProbe, null, 2));
    }
    if (report) {
      parts.push(reportToText(report));
      parts.push('--- JSON ---');
      parts.push(reportToJson(report));
    }
    if (!parts.length) return;
    await Share.share({
      title: 'AnyChess Storage Lab',
      message: parts.join('\n\n'),
    });
  }, [report, envProbe]);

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
      <Text style={styles.warn}>
        {fr
          ? 'PSS Android indisponible — la recette mémoire n’est PAS validée sur cet appareil.'
          : 'Android PSS unavailable — memory recipe is NOT validated on this device.'}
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
      {size >= 10000 ? (
        <Text style={styles.warn}>
          {fr
            ? 'Les tailles 10k/50k sont longues ; la matrice automatisée utilise 0 et 100 par défaut si ≥1000.'
            : '10k/50k are slow; the automated matrix uses 0 and 100 by default when size ≥1000.'}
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
          <Text style={styles.cardTitle}>
            SHA backend={envProbe.api.backend}
          </Text>
          {envProbe.checks.map((c) => (
            <Text key={c.id} style={styles.body} selectable>
              [{c.status}] {c.id} — {c.detail}
            </Text>
          ))}
        </View>
      ) : null}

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
            {fr ? 'Lancer la matrice automatisée' : 'Run automated matrix'}
          </Text>
        )}
      </Pressable>

      {error ? (
        <Text style={styles.fail} selectable>
          {error}
        </Text>
      ) : null}
      {liveStage ? (
        <Text style={styles.meta} selectable>
          {liveStage}
        </Text>
      ) : null}

      <Text style={styles.section}>{fr ? 'Scénarios' : 'Scenarios'}</Text>
      {(results ?? (SCENARIOS.map((s): ScenarioResult => ({
          id: s.id,
          status: 'not_run',
          detail: '',
          startedAt: null,
          endedAt: null,
        })))).map((r) => (
        <View key={r.runKey ?? `${r.id}-${r.size ?? 'x'}-${r.startedAt ?? ''}`} style={styles.card}>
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
          ? `KV AsyncStorage durable · ${FORCED_CLOSE_SIZE} parties · distinct de disk_full simulé`
          : `Durable AsyncStorage KV · ${FORCED_CLOSE_SIZE} games · distinct from simulated disk_full`}
      </Text>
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
      {forced ? (
        <Text style={styles.meta} selectable>
          armed={String(forced.armed)} stage={forced.lastStage ?? '—'} cursor=
          {forced.lastCursor ?? '—'} backend={forced.backend ?? '—'} games={forced.games ?? '—'}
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

      <Pressable
        disabled={!report && !envProbe}
        onPress={() => void shareReport()}
        style={[styles.btnSecondary, !report && !envProbe && styles.btnDisabled]}
        testID="storage-lab-share-report"
      >
        <Text style={styles.btnText}>
          {fr
            ? 'Exporter le rapport (env + matrice)'
            : 'Export report (env + matrix)'}
        </Text>
      </Pressable>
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
