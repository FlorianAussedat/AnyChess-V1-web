/**
 * Rehearsal-only instrumented boot UI — replaces the indefinite AnyChess splash
 * while bootstrap / migration runs. Copyable diagnostic even if a promise stalls.
 */
import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ANYCHESS_NAVY } from '@/lib/brand/splashTiming';
import {
  buildRehearsalBootProgressDiagnostic,
  getRehearsalBootProgress,
  subscribeRehearsalBootProgress,
  type RehearsalBootProgressSnapshot,
} from '@/lib/gameLibrary/sqlite/productRehearsalBootProgress.ts';
import { RehearsalIdentityCard } from '@/components/rehearsal/RehearsalIdentityCard';
import {
  readRehearsalBuildIdentity,
  type RehearsalBuildIdentity,
} from '@/lib/gameLibrary/sqlite/rehearsalBuildIdentity.ts';
import {
  readRehearsalRestoreDiagnostics,
  type RehearsalRestoreDiagnostics,
} from '@/lib/gameLibrary/sqlite/productRehearsalSession.ts';

export function RehearsalBootScreen({ fontsReady }: { fontsReady: boolean }) {
  const [snap, setSnap] = useState<RehearsalBootProgressSnapshot>(() => getRehearsalBootProgress());
  const [copied, setCopied] = useState(false);
  const [copyBusy, setCopyBusy] = useState(false);
  const [identity, setIdentity] = useState<RehearsalBuildIdentity | null>(null);
  const [restoreDiag, setRestoreDiag] = useState<RehearsalRestoreDiagnostics | null>(null);

  useEffect(() => subscribeRehearsalBootProgress(setSnap), []);

  useEffect(() => {
    void readRehearsalBuildIdentity()
      .then(setIdentity)
      .catch(() => setIdentity(null));
  }, []);

  useEffect(() => {
    let cancelled = false;
    let sampling = false;
    const sample = () => {
      if (sampling) return;
      sampling = true;
      void readRehearsalRestoreDiagnostics()
        .then((next) => {
          if (!cancelled) setRestoreDiag(next);
        })
        .catch(() => {
          if (!cancelled) setRestoreDiag(null);
        })
        .finally(() => {
          sampling = false;
        });
    };
    sample();
    const id = setInterval(sample, 1000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    const id = setInterval(() => setSnap(getRehearsalBootProgress()), 250);
    return () => clearInterval(id);
  }, []);

  const copy = async () => {
    if (copyBusy) return;
    setCopyBusy(true);
    setCopied(false);
    try {
      const text = await buildRehearsalBootProgressDiagnostic({
        reason: snap.stalled ? 'boot_stalled' : 'boot_in_progress',
      });
      const { copyToClipboard } = await import('@/lib/clipboard');
      await copyToClipboard(text);
      setCopied(true);
    } catch {
      setCopied(false);
    } finally {
      setCopyBusy(false);
    }
  };

  const elapsedSec = (snap.elapsedMs / 1000).toFixed(1);

  return (
    <View style={styles.root} testID="rehearsal-boot-screen">
      <ScrollView contentContainerStyle={styles.body}>
        <Text accessibilityRole="header" style={styles.title}>
          Démarrage rehearsal
        </Text>
        <Text style={styles.meta}>
          {fontsReady ? 'Polices prêtes' : 'Chargement des polices…'} · {elapsedSec}s
        </Text>
        <RehearsalIdentityCard identity={identity} compact />
        <Text style={styles.meta}>
          Récupération : {restoreDiag?.recovery.state ?? 'lecture…'}
        </Text>
        <Text style={styles.meta}>
          {restoreDiag?.detail ?? 'État de restauration en cours de lecture.'}
        </Text>
        <Text style={styles.meta}>
          Sous-étape session : {snap.sessionSubstep?.label ?? '—'}
          {snap.sessionSubstep?.detail ? ` — ${snap.sessionSubstep.detail}` : ''}
        </Text>
        <Text style={styles.meta}>
          Dernière opération : {snap.lastStartedLabel ?? '—'}
          {snap.stalled ? ' · SANS PROGRESSION' : ''}
        </Text>
        {snap.stalled ? (
          <Text style={styles.stall}>
            Aucune progression depuis {Math.round(snap.stallAfterMs / 1000)}s. Aucun reset ni
            migration concurrente. Copiez le diagnostic ci-dessous.
          </Text>
        ) : null}
        {snap.steps.map((step, index) => (
          <Text key={`${step.id}-${index}`} style={styles.step}>
            [{step.status}] {step.label}
            {step.detail ? ` — ${step.detail}` : ''}
          </Text>
        ))}
        <Pressable
          accessibilityRole="button"
          onPress={() => void copy()}
          disabled={copyBusy}
          style={[styles.button, copyBusy && { opacity: 0.6 }]}
          testID="rehearsal-boot-diagnostic-copy"
        >
          <Text style={styles.buttonText}>
            {copyBusy ? 'Préparation…' : copied ? 'Diagnostic copié' : 'Copier le diagnostic'}
          </Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: ANYCHESS_NAVY,
    zIndex: 20,
  },
  body: {
    paddingTop: 72,
    paddingHorizontal: 24,
    paddingBottom: 48,
    gap: 8,
  },
  title: {
    color: '#F8FAFC',
    fontSize: 22,
    fontWeight: '700',
    marginBottom: 8,
  },
  meta: {
    color: '#CBD5E1',
    fontSize: 14,
    marginBottom: 4,
  },
  stall: {
    color: '#FDE68A',
    fontSize: 14,
    marginVertical: 8,
  },
  step: {
    color: '#E2E8F0',
    fontSize: 13,
    fontFamily: 'monospace',
  },
  button: {
    marginTop: 20,
    backgroundColor: '#1E293B',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 8,
    alignSelf: 'flex-start',
  },
  buttonText: {
    color: '#F8FAFC',
    fontSize: 15,
    fontWeight: '600',
  },
});
