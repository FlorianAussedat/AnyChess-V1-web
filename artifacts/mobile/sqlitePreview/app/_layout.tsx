import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { admitGuestAccess } from '../../lib/sqlitePreview/guestAccess.ts';
import type { GuestSpaceResult } from '../../lib/sqlitePreview/guestSpace.ts';
import { ANYCHESS_NAVY } from '../../lib/brand/splashTiming.ts';

export default function SqlitePreviewLayout() {
  const [boot, setBoot] = useState<GuestSpaceResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    admitGuestAccess()
      .then((result) => {
        if (!cancelled) setBoot(result);
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'sqlitepreview_boot_failed');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (error || boot?.status === 'protected') {
    return (
      <SafeAreaProvider>
        <View style={styles.center} testID="sqlite-preview-protected">
          <StatusBar style="light" />
          <Text style={styles.title}>AnyChess</Text>
          <Text style={styles.body}>
            Protection active. La base n’est ni recréée ni remplacée par l’ancien stockage.
          </Text>
          <Text style={styles.meta}>{error ?? boot?.reason ?? 'sqlitepreview_protected'}</Text>
        </View>
      </SafeAreaProvider>
    );
  }

  if (!boot?.spaceId) {
    return (
      <SafeAreaProvider>
        <View style={styles.center}>
          <StatusBar style="light" />
          <ActivityIndicator color="#DCE8F5" />
        </View>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: ANYCHESS_NAVY } }} />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, backgroundColor: ANYCHESS_NAVY, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  title: { color: '#DCE8F5', fontSize: 28, fontWeight: '700' },
  body: { color: '#DCE8F5', fontSize: 16, textAlign: 'center' },
  meta: { color: '#FDE68A', fontSize: 13 },
});
