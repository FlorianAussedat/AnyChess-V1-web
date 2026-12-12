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
import { runStorageMigrations, startLocalWorkspace, startupFailure } from '@/lib/storage/runStorageMigrations';
import { loadActivitySessions } from '@/lib/activitySessions';
import {
  bindPgnTranslationLifecycle,
  reconcilePgnTranslationAfterBoot,
} from '@/lib/pgnComments';
import { useReleaseEphemeralOpeningSession } from '@/hooks/useReleaseEphemeralOpeningSession';
import {
  runPersonalBackupBootGate,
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
  reason,
}: {
  reason: string;
  onRetry: () => void;
  busy: boolean;
}) {
  return (
    <View style={styles.recovery} testID="personal-backup-recovery-screen">
      <Text style={styles.recoveryTitle}>
        Stockage protégé
      </Text>
      <Text style={styles.recoveryBody}>
        {reason}. Chargement et synchronisation suspendus. Réessayez après avoir vérifié l’espace disponible. Si le problème persiste, demandez une récupération avec ce diagnostic. Ne désinstallez pas l’application.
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

  const [ready, setReady] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [introDone, setIntroDone] = useState(false);

  const appReady =
    Boolean(fontsLoaded || fontError) && ready;

  useEffect(() => {
    installPersonalPgnGuard(() => {
      const state = getActiveCloudEngine().getState();
      if (!personalPgnWritesBlocked(state)) return;
      throw new PersonalPgnAccessError(tMsg('openings.accountRequiredTitle'));
    });
    return () => installPersonalPgnGuard(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void startLocalWorkspace({
      inspect: runStorageMigrations,
      recover: runPersonalBackupBootGate,
      cancelled: () => cancelled,
      load: async () => {
        await loadActivitySessions();
        await preferencesStore.loadForStartup();
      },
      enable: () => {
        setFailure(null);
        setReady(true);
        bindCloudLifecycle();
        void hydrateCloudSession().then(async () => {
          if (cancelled) return;
          bindPgnTranslationLifecycle();
          await reconcilePgnTranslationAfterBoot();
        }).catch(error => getActiveCloudEngine().noteBackgroundFailure('boot.hydrate', error));
      },
    }).catch(error => {
      if (cancelled) return;
      const issue = startupFailure(error);
      setFailure(issue.message + ' (' + issue.reason + ')');
      setRecoveryBusy(false);
      void SplashScreen.hideAsync().catch(() => {});
    });
    return () => { cancelled = true; };
  }, [attempt]);

  const onRetryRecovery = useCallback(() => {
    if (recoveryBusy) return;
    setRecoveryBusy(true);
    setAttempt(value => value + 1);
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
                {failure ? (
                  <PersonalBackupRecoveryScreen
                    onRetry={onRetryRecovery}
                    reason={failure}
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

                {!introDone && !failure ? (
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
