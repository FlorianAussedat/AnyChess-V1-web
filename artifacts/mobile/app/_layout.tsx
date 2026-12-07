import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { AnyChessSplashScreen } from '@/components/AnyChessSplashScreen';
import { NavigationShell } from '@/components/navigation/NavigationShell';
import { AppDialogHost } from '@/components/ui/AppDialogHost';
import { OfflineModelBanner } from '@/components/speech/OfflineModelBanner';
import { ANYCHESS_NAVY } from '@/lib/brand/splashTiming';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from '@expo-google-fonts/inter';
import { Feather, Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { holdNativeSplash } from '@/lib/brand/holdNativeSplash';
import { preferencesStore } from '@/lib/preferences';
import { bindCloudLifecycle, getActiveCloudEngine, hydrateCloudSession } from '@/lib/cloud';
import {
  installPersonalPgnGuard,
  personalPgnWritesBlocked,
  PersonalPgnAccessError,
} from '@/lib/repertoire/personalPgnAccess';
import { tMsg } from '@/lib/i18n';
import { runStorageMigrations } from '@/lib/storage';
import { loadActivitySessions } from '@/lib/activitySessions';
import {
  bindPgnTranslationLifecycle,
  reconcilePgnTranslationAfterBoot,
} from '@/lib/pgnComments';
import { useReleaseEphemeralOpeningSession } from '@/hooks/useReleaseEphemeralOpeningSession';
import {
  getPersonalBackupBootGateState,
  retryPersonalBackupBootGate,
  runPersonalBackupBootGate,
  subscribePersonalBackupBootGate,
} from '@/lib/personalBackup/bootResume';

holdNativeSplash();

const queryClient = new QueryClient();

/**
 * Root navigator. Each game mode is its own route with its own isolated
 * logic/state (GameProvider is scoped per-mode, not global), so modes never
 * accidentally share state.
 *
 * Main navigation is rendered in normal flow by NavigationShell, only on
 * the four main routes after the launch intro. Activity providers stay isolated.
 *
 * Launch intro (`AnyChessSplashScreen`) is mounted once here — never on the
 * Home route — so Accueil / Back / bottom-nav Home do not replay it.
 */
function RootLayoutNav() {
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
      <Stack.Screen name="utilisateur" />
      <Stack.Screen name="creer-compte" />
      <Stack.Screen name="parametres" />
      <Stack.Screen name="profil" />
      {typeof __DEV__ !== 'undefined' && __DEV__ ? (
        <Stack.Screen name="dev/voice-parser" options={{ headerShown: true }} />
      ) : null}
      {typeof __DEV__ !== 'undefined' && __DEV__ ? (
        <Stack.Screen name="dev/stockfish-uci" options={{ headerShown: true }} />
      ) : null}
      {(typeof __DEV__ !== 'undefined' && __DEV__) ||
      process.env.EXPO_PUBLIC_APP_CLIENT === 'dev' ||
      process.env.EXPO_PUBLIC_APP_CLIENT === 'preview' ? (
        <Stack.Screen name="dev/vosk-diagnose" options={{ headerShown: true }} />
      ) : null}
    </Stack>
  );
}

function PersonalBackupRecoveryScreen({
  onRetry,
  busy,
}: {
  onRetry: () => void;
  busy: boolean;
}) {
  return (
    <View style={styles.recovery} testID="personal-backup-recovery-screen">
      <Text style={styles.recoveryTitle}>
        {tMsg('backup.recoveryTitle')}
      </Text>
      <Text style={styles.recoveryBody}>
        {tMsg('backup.recoveryBody')}
      </Text>
      <Pressable
        onPress={onRetry}
        disabled={busy}
        style={[styles.recoveryButton, busy ? { opacity: 0.6 } : null]}
        testID="personal-backup-recovery-retry"
      >
        <Text style={styles.recoveryButtonText}>
          {busy ? tMsg('backup.recoveryBusy') : tMsg('backup.recoveryRetry')}
        </Text>
      </Pressable>
    </View>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    ...Ionicons.font,
    ...Feather.font,
  });

  const [prefsHydrated, setPrefsHydrated] = useState(() =>
    preferencesStore.isHydrated(),
  );
  const [bootGateReady, setBootGateReady] = useState(
    () => getPersonalBackupBootGateState().status === 'ready',
  );
  const [bootGateFailed, setBootGateFailed] = useState(
    () => getPersonalBackupBootGateState().status === 'failed',
  );
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [introDone, setIntroDone] = useState(false);

  const appReady =
    Boolean(fontsLoaded || fontError) && prefsHydrated && bootGateReady;

  useEffect(() => {
    installPersonalPgnGuard(() => {
      const state = getActiveCloudEngine().getState();
      if (!personalPgnWritesBlocked(state)) return;
      throw new PersonalPgnAccessError(tMsg('openings.accountRequiredTitle'));
    });
    return () => installPersonalPgnGuard(null);
  }, []);

  useEffect(() => {
    return subscribePersonalBackupBootGate(() => {
      const gate = getPersonalBackupBootGateState();
      setBootGateReady(gate.status === 'ready');
      setBootGateFailed(gate.status === 'failed');
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // 1) Storage + migrations
      await runStorageMigrations().catch(() => {});
      if (cancelled) return;

      // 2–3) Journal/hold + recovery (blocks stores/cloud until ready)
      const gate = await runPersonalBackupBootGate();
      if (cancelled) return;
      if (gate.status === 'failed') {
        setBootGateFailed(true);
        setBootGateReady(false);
        // Keep splash/bridge; do not hydrate business stores or open cloud sync.
        return;
      }

      setBootGateReady(true);
      setBootGateFailed(false);

      // 4) Load stores only after recovery completed
      await loadActivitySessions().catch(() => {});
      try {
        await preferencesStore.ensureLoaded();
      } catch {
        /* continue */
      }
      if (cancelled) return;
      setPrefsHydrated(true);

      // 5) Cloud init — sync remains blocked while personalBackupHold is set
      bindCloudLifecycle();
      void hydrateCloudSession()
        .catch((error) =>
          getActiveCloudEngine().noteBackgroundFailure(
            'boot.cloud_hydrate',
            error,
          ),
        )
        .finally(() => {
          bindPgnTranslationLifecycle();
          void reconcilePgnTranslationAfterBoot().catch((error) =>
            getActiveCloudEngine().noteBackgroundFailure(
              'boot.translation_reconcile',
              error,
            ),
          );
        })
        .catch((error) =>
          getActiveCloudEngine().noteBackgroundFailure(
            'boot.cloud_finally',
            error,
          ),
        );
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const onRetryRecovery = useCallback(() => {
    if (recoveryBusy) return;
    setRecoveryBusy(true);
    void retryPersonalBackupBootGate()
      .then(async (gate) => {
        if (gate.status !== 'ready') return;
        setBootGateReady(true);
        setBootGateFailed(false);
        await loadActivitySessions().catch(() => {});
        try {
          await preferencesStore.ensureLoaded();
        } catch {
          /* continue */
        }
        setPrefsHydrated(true);
        bindCloudLifecycle();
        void hydrateCloudSession().catch((error) =>
          getActiveCloudEngine().noteBackgroundFailure(
            'boot.cloud_hydrate',
            error,
          ),
        );
      })
      .finally(() => setRecoveryBusy(false));
  }, [recoveryBusy]);

  const hideNativeSplash = useCallback(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  const onIntroFinished = useCallback(() => {
    setIntroDone(true);
  }, []);

  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <GestureHandlerRootView style={styles.root}>
            <KeyboardProvider>
              <View style={styles.root}>
                <StatusBar style="light" backgroundColor={ANYCHESS_NAVY} />
                {bootGateFailed ? (
                  <PersonalBackupRecoveryScreen
                    onRetry={onRetryRecovery}
                    busy={recoveryBusy}
                  />
                ) : appReady ? (
                  <NavigationShell introDone={introDone}>
                    <RootLayoutNav />
                  </NavigationShell>
                ) : (
                  <View
                    style={styles.bootBridge}
                    testID="anychess-boot-bridge"
                  />
                )}

                {appReady ? <OfflineModelBanner /> : null}
                {appReady ? <AppDialogHost /> : null}

                {!introDone && !bootGateFailed ? (
                  <AnyChessSplashScreen
                    appReady={appReady}
                    onPainted={hideNativeSplash}
                    onFinished={onIntroFinished}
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
  root: {
    flex: 1,
    backgroundColor: ANYCHESS_NAVY,
  },
  content: {
    flex: 1,
    backgroundColor: ANYCHESS_NAVY,
  },
  bootBridge: {
    flex: 1,
    backgroundColor: ANYCHESS_NAVY,
  },
  recovery: {
    flex: 1,
    backgroundColor: ANYCHESS_NAVY,
    paddingHorizontal: 24,
    justifyContent: 'center',
    gap: 16,
  },
  recoveryTitle: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '600',
  },
  recoveryBody: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 15,
    lineHeight: 22,
  },
  recoveryButton: {
    marginTop: 8,
    backgroundColor: '#E8B84A',
    borderRadius: 10,
    paddingVertical: 14,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  recoveryButtonText: {
    color: ANYCHESS_NAVY,
    fontSize: 16,
    fontWeight: '700',
  },
});
