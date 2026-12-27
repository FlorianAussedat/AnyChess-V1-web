import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from '@expo-google-fonts/inter';
import { Feather, Ionicons } from '@expo/vector-icons';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { AnyChessSplashScreen } from '@/components/AnyChessSplashScreen';
import { NavigationShell } from '@/components/navigation/NavigationShell';
import { AppDialogHost } from '@/components/ui/AppDialogHost';
import { OfflineModelBanner } from '@/components/speech/OfflineModelBanner';
import { ANYCHESS_NAVY } from '@/lib/brand/splashTiming';
import { holdNativeSplash } from '@/lib/brand/holdNativeSplash';
import { useReleaseEphemeralOpeningSession } from '@/hooks/useReleaseEphemeralOpeningSession';
import { bindGuestProductStorage } from '@/lib/sqlitePreview/bindGuestProductStorage';
import { bindCloudLifecycle } from '@/lib/cloud/lifecycle';
import { admittedGuestSpace } from '@/lib/sqlitePreview/guestAccess';
import {
  consumeGuestRestoreRoute,
  guestProductReloadEpoch,
  subscribeGuestProductReload,
} from '@/lib/sqlitePreview/guestProductReload';
import type { GuestSpaceResult } from '@/lib/sqlitePreview/guestSpace';

holdNativeSplash();

const queryClient = new QueryClient();

function HistoricalNav() {
  useReleaseEphemeralOpeningSession();
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="classic" />
      <Stack.Screen name="openings" />
      <Stack.Screen name="blind" />
      <Stack.Screen name="puzzles" />
      <Stack.Screen name="visualisation" />
      <Stack.Screen name="quiz-ouverture" />
      <Stack.Screen name="parties" />
      <Stack.Screen name="records" />
      <Stack.Screen name="parametres" />
      <Stack.Screen name="utilisateur" />
      <Stack.Screen name="creer-compte" />
      <Stack.Screen name="profil" />
      <Stack.Screen name="open" />
      <Stack.Screen name="mes-donnees" />
      <Stack.Screen name="sauvegardes" />
      <Stack.Screen name="diagnostic-stockage" />
    </Stack>
  );
}

export default function SqlitePreviewLayout() {
  const router = useRouter();
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    ...Ionicons.font,
    ...Feather.font,
  });
  const [boot, setBoot] = useState<GuestSpaceResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [introDone, setIntroDone] = useState(false);
  const restoreEpoch = useSyncExternalStore(
    subscribeGuestProductReload,
    guestProductReloadEpoch,
    guestProductReloadEpoch,
  );

  useEffect(() => bindCloudLifecycle(), []);

  useEffect(() => {
    let cancelled = false;
    bindGuestProductStorage()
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

  const hideNativeSplash = useCallback(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  useEffect(() => {
    if (!restoreEpoch) return;
    queryClient.clear();
    const space = admittedGuestSpace();
    if (space) setBoot(space);
    const path = consumeGuestRestoreRoute();
    if (path) router.replace(path as '/sauvegardes');
  }, [restoreEpoch, router]);

  if (error || boot?.status === 'protected') {
    return (
      <SafeAreaProvider>
        <View onLayout={hideNativeSplash} style={styles.center} testID="sqlite-preview-protected">
          <StatusBar style="light" />
          <Text style={styles.title}>AnyChess</Text>
          <Text style={styles.body}>
            Protection active. La base n’est ni recréée ni remplacée par l’ancien stockage.
          </Text>
          {(error ?? boot?.reason)?.startsWith('sqlite_cloud_restore_') && (
            <Text style={styles.body}>Restauration interrompue. Conservez les fichiers et copiez le code ci-dessous avant toute réinstallation.</Text>
          )}
          <Text selectable style={styles.meta}>{error ?? boot?.reason ?? 'sqlitepreview_protected'}</Text>
        </View>
      </SafeAreaProvider>
    );
  }

  const appReady = Boolean(fontsLoaded || fontError) && Boolean(boot?.spaceId);

  if (!appReady) {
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
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <GestureHandlerRootView style={styles.root}>
            <KeyboardProvider>
              <View style={styles.root}>
                <StatusBar style="light" backgroundColor={ANYCHESS_NAVY} />
                <NavigationShell key={restoreEpoch} introDone={introDone}>
                  <HistoricalNav />
                </NavigationShell>
                <OfflineModelBanner />
                <AppDialogHost />
                {!introDone ? (
                  <AnyChessSplashScreen
                    appReady={appReady}
                    onPainted={hideNativeSplash}
                    onFinished={() => setIntroDone(true)}
                  />
                ) : null}
              </View>
            </KeyboardProvider>
          </GestureHandlerRootView>
        </QueryClientProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ANYCHESS_NAVY },
  center: { flex: 1, backgroundColor: ANYCHESS_NAVY, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  title: { color: '#DCE8F5', fontSize: 28, fontWeight: '700' },
  body: { color: '#DCE8F5', fontSize: 16, textAlign: 'center' },
  meta: { color: '#FDE68A', fontSize: 13 },
});
