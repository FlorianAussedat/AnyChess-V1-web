import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { bootSqlitePreviewGuest, diagnoseSqlitePreviewFiles } from './boot.ts';
import { formatSqlitePreviewDiagnostic } from './diagnostic.ts';
import type { GuestSpaceResult } from './guestSpace.ts';
import { SQLITE_PREVIEW_NAME, SQLITE_PREVIEW_PACKAGE } from './constants.ts';
import {
  readGuestBusiness,
  writeSyntheticGuestBusiness,
  type GuestBusinessSnapshot,
} from './guestBusiness.ts';
import { openNativeSqlitePreviewDatabase } from './nativeRuntime.ts';

const CLOSED = [
  'Compte et synchronisation',
  'Sauvegarde appareil',
  'Entraînement et score',
  'Écrans historiques complets',
];

export function SqlitePreviewRoot() {
  const [boot, setBoot] = useState<GuestSpaceResult | null>(null);
  const [business, setBusiness] = useState<GuestBusinessSnapshot | null>(null);
  const [diagnostic, setDiagnostic] = useState<string>('diagnostic en attente');
  const [error, setError] = useState<string | null>(null);

  const refreshDiagnostic = useCallback(async () => {
    const report = await diagnoseSqlitePreviewFiles();
    setDiagnostic(formatSqlitePreviewDiagnostic(report));
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await refreshDiagnostic();
        const result = await bootSqlitePreviewGuest();
        if (!cancelled) setBoot(result);
        if (result.spaceId && result.status !== 'protected') {
          const db = await openNativeSqlitePreviewDatabase();
          try {
            const snapshot = result.empty
              ? await writeSyntheticGuestBusiness(db, result.spaceId)
              : await readGuestBusiness(db, result.spaceId);
            if (!cancelled) setBusiness(snapshot);
          } finally {
            await db.close();
          }
        }
        await refreshDiagnostic();
      } catch (caught) {
        if (!cancelled) {
          setError(caught instanceof Error ? caught.message : 'sqlitepreview_boot_failed');
        }
        await refreshDiagnostic().catch(() => {});
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshDiagnostic]);

  const protectedMode = boot?.status === 'protected' || error != null;

  return (
    <SafeAreaView style={styles.root} testID="sqlite-preview-root">
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.kicker}>{SQLITE_PREVIEW_PACKAGE}</Text>
        <Text style={styles.title}>{SQLITE_PREVIEW_NAME}</Text>
        <Text style={styles.body}>
          Sonde locale S0/S1. Aucun compte, aucun ancien stockage, aucune migration historique.
        </Text>
        <View style={styles.card}>
          <Text style={styles.label}>État</Text>
          <Text style={styles.value} testID="sqlite-preview-status">
            {error ?? boot?.status ?? 'démarrage'}
          </Text>
          <Text style={styles.meta}>origine {boot?.origin ?? '—'}</Text>
          <Text style={styles.meta}>espace {boot?.spaceId ?? '—'}</Text>
          <Text style={styles.meta}>propriétaire {boot?.owner ?? '—'}</Text>
          <Text style={styles.meta}>génération {boot?.generation ?? '—'}</Text>
          {boot?.reason ? <Text style={styles.warn}>motif {boot.reason}</Text> : null}
          {business ? (
            <Text style={styles.meta}>
              {business.folderName} · {business.white}–{business.black} · {business.moves.join(' ')}
            </Text>
          ) : null}
          {protectedMode ? (
            <Text style={styles.warn}>
              Protection active. La base n’est ni recréée ni remplacée par l’ancien stockage.
            </Text>
          ) : null}
        </View>
        <View style={styles.card}>
          <Text style={styles.label}>Diagnostic fichiers</Text>
          <Text style={styles.diag} selectable testID="sqlite-preview-diagnostic">
            {diagnostic}
          </Text>
          <Pressable style={styles.button} onPress={() => void refreshDiagnostic()}>
            <Text style={styles.buttonText}>Relire les fichiers</Text>
          </Pressable>
        </View>
        <View style={styles.card}>
          <Text style={styles.label}>Hors périmètre de cette sonde</Text>
          {CLOSED.map((item) => (
            <Text key={item} style={styles.meta}>
              {item} — indisponible
            </Text>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0D4E4A' },
  content: { padding: 20, gap: 16 },
  kicker: { color: '#99F6E4', fontSize: 12 },
  title: { color: '#F0FDFA', fontSize: 28, fontWeight: '700' },
  body: { color: '#CCFBF1', fontSize: 15, lineHeight: 22 },
  card: { backgroundColor: '#115E59', borderRadius: 12, padding: 14, gap: 6 },
  label: { color: '#99F6E4', fontSize: 12, textTransform: 'uppercase' },
  value: { color: '#F0FDFA', fontSize: 22, fontWeight: '700' },
  meta: { color: '#CCFBF1', fontSize: 14 },
  warn: { color: '#FDE68A', fontSize: 14, marginTop: 6 },
  diag: { color: '#F0FDFA', fontSize: 12, lineHeight: 18 },
  button: {
    marginTop: 8,
    alignSelf: 'flex-start',
    backgroundColor: '#F0FDFA',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  buttonText: { color: '#0D4E4A', fontWeight: '700' },
});
