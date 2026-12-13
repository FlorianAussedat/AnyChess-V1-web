import React, { useCallback, useMemo, useState } from 'react';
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

const STATUS_COLOR: Record<string, string> = {
  passed: '#1B7F4E',
  failed: '#A12828',
  skipped: '#6B7280',
  not_run: '#9CA3AF',
  needs_manual: '#B45309',
};

export function StorageLabScreen() {
  const [lang, setLang] = useState<'fr' | 'en'>('fr');
  const fr = lang === 'fr';
  const [size, setSize] = useState<LibrarySize>(100);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<ScenarioResult[] | null>(null);
  const [report, setReport] = useState<StorageLabReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guideStep, setGuideStep] = useState(0);
  const offline = useMemo(() => storageLabOfflinePolicy(), []);

  const runMatrix = useCallback(async () => {
    if (!isStorageLabRuntime()) {
      setError('storage_lab_runtime_required');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const out = await runNativeAutomatedScenarios({
        sizes: size >= 1000 ? [0, 100] : [0, size === 0 ? 0 : size],
      });
      setResults(out.results);
      setReport(out.report);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [size]);

  const shareReport = useCallback(async () => {
    if (!report) return;
    const text = reportToText(report);
    const json = reportToJson(report);
    await Share.share({
      title: 'AnyChess Storage Lab',
      message: `${text}\n\n--- JSON ---\n${json}`,
    });
  }, [report]);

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
      <Text style={styles.meta}>
        package com.anychess.storagelab · supabase={String(!offline.supabaseDisabled)} · sync=
        {String(!offline.cloudSyncDisabled)}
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
            <Text style={styles.chipText}>{n}</Text>
          </Pressable>
        ))}
      </View>
      {size >= 10000 ? (
        <Text style={styles.warn}>
          {fr
            ? 'Les tailles 10k/50k sont longues ; la matrice automatisée Node utilise 0 et 100 par défaut si ≥1000.'
            : '10k/50k are slow; the automated Node matrix uses 0 and 100 by default when size ≥1000.'}
        </Text>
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

      <Text style={styles.section}>{fr ? 'Scénarios' : 'Scenarios'}</Text>
      {(results ?? SCENARIOS.map((s) => ({
        id: s.id,
        status: 'not_run' as const,
        detail: '',
        startedAt: null,
        endedAt: null,
      }))).map((r) => (
        <View key={r.id} style={styles.card}>
          <Text style={[styles.status, { color: STATUS_COLOR[r.status] ?? '#000' }]}>
            {r.status}
          </Text>
          <Text style={styles.cardTitle}>{r.id}</Text>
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
      <Text style={styles.body}>
        {fr ? kinds.note : kinds.note}
      </Text>
      <Text style={styles.meta}>
        {fr ? 'Simulé : ' : 'Simulated: '}
        {kinds.simulated.join(' · ')}
      </Text>
      <Text style={styles.meta}>
        {fr ? 'Physique : ' : 'Physical: '}
        {kinds.physical.join(' · ')}
      </Text>

      <Pressable
        disabled={!report}
        onPress={() => void shareReport()}
        style={[styles.btnSecondary, !report && styles.btnDisabled]}
        testID="storage-lab-share-report"
      >
        <Text style={styles.btnText}>
          {fr ? 'Exporter le rapport (texte + JSON)' : 'Export report (text + JSON)'}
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
  warn: { fontSize: 12, color: '#B45309' },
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
