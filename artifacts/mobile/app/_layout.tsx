import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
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
import { PhysicalDiagnosticPanel } from '@/components/storage/PhysicalDiagnosticPanel';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { holdNativeSplash } from '@/lib/brand/holdNativeSplash';
import { preferencesStore, languageFromDevice } from '@/lib/preferences';
import { bindCloudLifecycle, getActiveCloudEngine, hydrateCloudSession } from '@/lib/cloud';
import {
  installPersonalPgnGuard,
  personalPgnWritesBlocked,
  PersonalPgnAccessError,
} from '@/lib/repertoire/personalPgnAccess';
import { tMsg } from '@/lib/i18n';
import {
  runStorageMigrations,
  startLocalWorkspace,
  startupFailure,
  recoveryReason,
  readRescuePage,
  type Reason,
} from '@/lib/storage/runStorageMigrations';
import { loadActivitySessions } from '@/lib/activitySessions';
import { bindPgnTranslationLifecycle, reconcilePgnTranslationAfterBoot } from '@/lib/pgnComments';
import { useReleaseEphemeralOpeningSession } from '@/hooks/useReleaseEphemeralOpeningSession';
import { runPersonalBackupBootGate } from '@/lib/personalBackup/bootResume';
import {
  isStorageLabRuntime,
  shouldBypassProductBootstrap,
} from '@/lib/storageLab/environment.ts';
import { StorageLabScreen } from '@/components/storageLab/StorageLabScreen.tsx';
import { isProductRehearsalRuntime } from '@/lib/gameLibrary/sqlite/productRehearsalRuntime.ts';
import { RehearsalBootScreen } from '@/components/rehearsal/RehearsalBootScreen.tsx';
import { RehearsalIdentityCard } from '@/components/rehearsal/RehearsalIdentityCard';
import {
  readRehearsalBuildIdentity,
  type RehearsalBuildIdentity,
} from '@/lib/gameLibrary/sqlite/rehearsalBuildIdentity.ts';
import {
  readRehearsalRestoreDiagnostics,
  type RehearsalRestoreDiagnostics,
} from '@/lib/gameLibrary/sqlite/productRehearsalSession.ts';

holdNativeSplash();

const queryClient = new QueryClient();
/** Evaluated once at module load — uses EXPO_PUBLIC_* and/or baked expo config. */
const STORAGE_LAB = shouldBypassProductBootstrap();
/** Isolated recipe package — instrumented boot UI instead of an indefinite splash. */
const PRODUCT_REHEARSAL = !STORAGE_LAB && isProductRehearsalRuntime();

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
  if (STORAGE_LAB) {
    return (
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="storage-lab" />
      </Stack>
    );
  }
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
      <Stack.Screen name="diagnostic-stockage" />
      <Stack.Screen name="profil" />
      <Stack.Screen name="storage-lab" />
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
  reason: Reason;
  onRetry: () => void;
  busy: boolean;
}) {
  const [language, setLanguage] = useState(languageFromDevice);
  const [page, setPage] = useState<Awaited<ReturnType<typeof readRescuePage>> | null>(null);
  const [reading, setReading] = useState(false);
  const [denied, setDenied] = useState(false);
  const [diagnosticBusy, setDiagnosticBusy] = useState(false);
  const [diagnosticCopied, setDiagnosticCopied] = useState(false);
  const [rehearsalRuntime, setRehearsalRuntime] = useState(false);
  const [identity, setIdentity] = useState<RehearsalBuildIdentity | null>(null);
  const [restoreDiag, setRestoreDiag] = useState<RehearsalRestoreDiagnostics | null>(null);
  const [pendingImport, setPendingImport] = useState<{
    digest: string;
    generation: string;
    cursor: number;
    total: number;
  } | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const fr = language === 'fr';
  useEffect(() => {
    let cancelled = false;
    void import('@/lib/gameLibrary/sqlite/productRehearsalRuntime.ts').then((mod) => {
      const rehearsal = mod.isProductRehearsalRuntime();
      if (!cancelled) setRehearsalRuntime(rehearsal);
      if (!rehearsal) return;
      void readRehearsalBuildIdentity()
        .then((next) => {
          if (!cancelled) setIdentity(next);
        })
        .catch(() => {
          if (!cancelled) setIdentity(null);
        });
      void readRehearsalRestoreDiagnostics()
        .then((next) => {
          if (!cancelled) setRestoreDiag(next);
        })
        .catch(() => {
          if (!cancelled) setRestoreDiag(null);
        });
      void (async () => {
        try {
          const { getPublishedWorkspacePort } = await import(
            '@/lib/gameLibrary/sqlite/previewPublishedSession.ts'
          );
          const { readOpenImportJournal } = await import(
            '@/lib/gameLibrary/sqlite/importRecovery.ts'
          );
          const port = await getPublishedWorkspacePort();
          if (!port) return;
          const journal = await port.db.withTransaction((tx) =>
            readOpenImportJournal(tx, port.owner),
          );
          if (!cancelled && journal) {
            setPendingImport({
              digest: journal.digest,
              generation: journal.generation,
              cursor: journal.cursor,
              total: journal.total,
            });
          }
        } catch {
          if (!cancelled) setPendingImport(null);
        }
      })();
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const consult = async (index: number) => {
    setPage(null);
    setReading(true);
    try {
      setPage(await readRescuePage(index));
    } catch {
      setDenied(true);
    } finally {
      setReading(false);
    }
  };
  const copyRehearsalDiagnostic = async () => {
    if (diagnosticBusy) return;
    setDiagnosticBusy(true);
    setDiagnosticCopied(false);
    try {
      const { buildRehearsalBlockedDiagnostic } = await import(
        '@/lib/gameLibrary/sqlite/productRehearsalBootstrap.ts'
      );
      const { copyToClipboard } = await import('@/lib/clipboard');
      await copyToClipboard(await buildRehearsalBlockedDiagnostic({ reason }));
      setDiagnosticCopied(true);
    } catch {
      setDiagnosticCopied(false);
    } finally {
      setDiagnosticBusy(false);
    }
  };
  const blocked = busy || reading || diagnosticBusy || importBusy;
  const button = (label: string, action: () => void, id?: string) => (
    <Pressable
      accessibilityRole="button"
      onPress={action}
      disabled={blocked}
      style={[styles.recoveryButton, blocked && { opacity: 0.6 }]}
      testID={id}
    >
      <Text style={styles.recoveryButtonText}>{label}</Text>
    </Pressable>
  );
  const runImportRecovery = async (action: 'resume' | 'abandon') => {
    if (importBusy || !pendingImport) return;
    setImportBusy(true);
    setImportError(null);
    try {
      const { getPublishedWorkspacePort } = await import(
        '@/lib/gameLibrary/sqlite/previewPublishedSession.ts'
      );
      const { resumeInterruptedImport, abandonInterruptedImport } = await import(
        '@/lib/gameLibrary/sqlite/importRecovery.ts'
      );
      const port = await getPublishedWorkspacePort();
      if (!port) throw new Error('import_recovery_unavailable');
      if (action === 'resume') await resumeInterruptedImport(port);
      else await abandonInterruptedImport(port, pendingImport.digest);
      onRetry();
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error));
    } finally {
      setImportBusy(false);
    }
  };
  return (
    <ScrollView contentContainerStyle={styles.recovery} testID="personal-backup-recovery-screen">
      <Text accessibilityRole="header" style={styles.recoveryTitle}>
        {fr ? 'Stockage protégé' : 'Storage protected'}
      </Text>
      <Text selectable style={styles.recoveryBody}>
        {recoveryReason(reason, language)} ({reason})
      </Text>
      <Text style={styles.recoveryBody}>
        {fr
          ? 'Chargement et synchronisation suspendus. Ne désinstallez pas l’application et n’effacez pas ses données. Aucune conservation ni restauration n’est affirmée sans vérification. Si le problème persiste, demandez une récupération assistée avec le code ci-dessus.'
          : 'Loading and sync are paused. Do not uninstall the app or clear its data. Nothing is claimed kept or restored without verification. If the issue persists, request assisted recovery with the code above.'}
      </Text>
      {rehearsalRuntime ? <RehearsalIdentityCard identity={identity} compact /> : null}
      {rehearsalRuntime ? (
        <Text selectable style={styles.recoveryBody}>
          {fr ? 'Récupération' : 'Recovery'}: {restoreDiag?.recovery.state ?? '—'}
          {'\n'}
          {restoreDiag?.detail ??
            (fr
              ? 'État de restauration non lu.'
              : 'Restore state not read.')}
        </Text>
      ) : null}
      {rehearsalRuntime && pendingImport ? (
        <>
          <Text selectable style={styles.recoveryBody} testID="rehearsal-import-journal-open">
            {`import.journal.${pendingImport.generation} ${pendingImport.cursor}/${pendingImport.total}`}
          </Text>
          <Text selectable style={styles.recoveryBody}>
            {fr ? 'Import interrompu' : 'Interrupted import'}: {pendingImport.cursor}/
            {pendingImport.total}
          </Text>
          {button(
            importBusy
              ? fr
                ? 'Traitement…'
                : 'Working…'
              : fr
                ? 'Reprendre l’import interrompu'
                : 'Resume the interrupted import',
            () => void runImportRecovery('resume'),
            'rehearsal-import-resume',
          )}
          {button(
            fr ? 'Abandonner l’import interrompu' : 'Abandon the interrupted import',
            () => void runImportRecovery('abandon'),
            'rehearsal-import-abandon',
          )}
          {importError ? (
            <Text selectable style={styles.recoveryBody}>
              {importError}
            </Text>
          ) : null}
        </>
      ) : null}
      <PhysicalDiagnosticPanel
        runLabel={fr ? 'Lancer le diagnostic physique' : 'Run physical diagnostic'}
        copyLabel={fr ? 'Copier le rapport' : 'Copy report'}
        copiedLabel={fr ? 'Rapport copié' : 'Report copied'}
        exportLabel={fr ? 'Exporter le rapport anonymisé' : 'Export anonymized report'}
        textColor="#FFFFFF"
        accentColor="#E8B84A"
        mutedColor="rgba(255,255,255,0.82)"
      />
      {button(fr ? 'English' : 'Français', () => setLanguage(fr ? 'en' : 'fr'))}
      {button(
        busy ? (fr ? 'Vérification…' : 'Checking…') : fr ? 'Réessayer' : 'Retry',
        () => {
          setPage(null);
          setDenied(false);
          onRetry();
        },
        'personal-backup-recovery-retry',
      )}
      {rehearsalRuntime &&
        button(
          diagnosticBusy
            ? fr
              ? 'Préparation…'
              : 'Preparing…'
            : diagnosticCopied
              ? fr
                ? 'Diagnostic copié'
                : 'Diagnostic copied'
              : fr
                ? 'Copier le diagnostic recette'
                : 'Copy recipe diagnostic',
          () => void copyRehearsalDiagnostic(),
          'rehearsal-blocked-diagnostic-copy',
        )}
      {!page &&
        !denied &&
        !busy &&
        button(
          fr ? 'Vérifier l’accès aux PGN en lecture seule' : 'Check read-only PGN access',
          () => void consult(0),
        )}
      {denied && (
        <Text style={styles.recoveryBody}>
          {fr
            ? 'Consultation indisponible. Aucun PGN vérifié accessible dans cet espace.'
            : 'Read-only access unavailable. No verified PGN accessible in this workspace.'}
        </Text>
      )}
      {page && (
        <>
          {button(fr ? 'Fermer la consultation' : 'Close viewer', () => setPage(null))}
          <Text style={styles.recoveryBody}>
            PGN {page.index + 1} / {page.total}
          </Text>
          <Text selectable style={styles.recoveryBody}>
            {page.pgn}
          </Text>
          {page.index > 0 &&
            button(fr ? 'Précédent' : 'Previous', () => void consult(page.index - 1))}
          {page.index + 1 < page.total &&
            button(fr ? 'Suivant' : 'Next', () => void consult(page.index + 1))}
        </>
      )}
    </ScrollView>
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

  const [ready, setReady] = useState(STORAGE_LAB);
  const [failure, setFailure] = useState<Reason | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [introDone, setIntroDone] = useState(STORAGE_LAB);
  const [rehearsalBooting, setRehearsalBooting] = useState(PRODUCT_REHEARSAL);

  const appReady = Boolean(fontsLoaded || fontError) && ready;
  const fontsReady = Boolean(fontsLoaded || fontError);

  useEffect(() => {
    if (STORAGE_LAB || PRODUCT_REHEARSAL) {
      // Rehearsal: hide native splash immediately so the instrumented boot UI can paint.
      void SplashScreen.hideAsync().catch(() => {});
      return;
    }
    installPersonalPgnGuard(() => {
      const state = getActiveCloudEngine().getState();
      if (!personalPgnWritesBlocked(state)) return;
      throw new PersonalPgnAccessError(tMsg('openings.accountRequiredTitle'));
    });
    return () => installPersonalPgnGuard(null);
  }, []);

  useEffect(() => {
    if (STORAGE_LAB) return;
    let cancelled = false;
    void (async () => {
      try {
        // Storage Lab vc2/vc3 lesson: detect the isolated package before product
        // marker protections. Rehearsal keeps real product screens after bootstrap.
        if (PRODUCT_REHEARSAL || isProductRehearsalRuntime()) {
          setRehearsalBooting(true);
          const { bootstrapProductRehearsalWorkspace } = await import(
            '@/lib/gameLibrary/sqlite/productRehearsalBootstrap.ts'
          );
          const {
            beginRehearsalBootStep,
            endRehearsalBootStep,
          } = await import('@/lib/gameLibrary/sqlite/productRehearsalBootProgress.ts');
          await bootstrapProductRehearsalWorkspace();
          if (cancelled) return;
          beginRehearsalBootStep('load_preferences', 'Chargement des préférences');
          await loadActivitySessions();
          await preferencesStore.loadForStartup();
          endRehearsalBootStep('load_preferences');
          if (cancelled) return;
          beginRehearsalBootStep('mount_ui', 'Montage de l’interface produit');
          setFailure(null);
          setReady(true);
          setRehearsalBooting(false);
          endRehearsalBootStep('mount_ui');
          // Never hydrate cloud / remote services on the recipe package.
          return;
        }
        {
          const { loadPreviewLibrarySqliteActivation } = await import(
            '@/lib/gameLibrary/sqlite/previewLibrarySqliteActivation'
          );
          const { rawAsyncKeyValueStorage } = await import(
            '@/lib/storage/AsyncKeyValueStorage'
          );
          await loadPreviewLibrarySqliteActivation(rawAsyncKeyValueStorage);
        }
        await startLocalWorkspace({
          inspect: runStorageMigrations,
          recover: runPersonalBackupBootGate,
          cancelled: () => cancelled,
          maybeMigratePreviewLibrary: async () => {
            // Default OFF — compile-time flags stay false; runtime arm is device-local.
            const { isPreviewLibrarySqliteMigrateEnabled } = await import(
              '@/lib/gameLibrary/sqlite/previewLibrarySqliteActivation'
            );
            if (!isPreviewLibrarySqliteMigrateEnabled()) return;
            const { maybeMigratePreviewLibrary } = await import(
              '@/lib/gameLibrary/sqlite/maybeMigratePreviewLibrary'
            );
            const { getOpeningsSqliteDb } = await import(
              '@/lib/openingsSqlite/openingsDbSingleton'
            );
            const { rawAsyncKeyValueStorage } = await import(
              '@/lib/storage/AsyncKeyValueStorage'
            );
            const { resolveMigrationKeyValueStorage } = await import(
              '@/lib/gameLibrary/sqlite/migrationKv'
            );
            const { CLOUD_ACTIVE_USER_KEY } = await import('@/lib/cloud/syncableKeys');
            const kv = resolveMigrationKeyValueStorage(rawAsyncKeyValueStorage);
            const owner = (await kv.getItem(CLOUD_ACTIVE_USER_KEY)) ?? 'guest';
            let db = await getOpeningsSqliteDb();
            const previewPort = {
              db,
              kv,
              owner,
              reopen: async () => {
                db = await getOpeningsSqliteDb();
                return db;
              },
            };
            await maybeMigratePreviewLibrary(previewPort);
            const { bindPreviewPublishedLibrary } = await import(
              '@/lib/gameLibrary/sqlite/bindPreviewPublishedLibrary'
            );
            await bindPreviewPublishedLibrary({
              ...previewPort,
              get db() {
                return db;
              },
            });
          },
          load: async () => {
            await loadActivitySessions();
            await preferencesStore.loadForStartup();
          },
          enable: () => {
            setFailure(null);
            setReady(true);
            void (async () => {
              bindCloudLifecycle();
              try {
                await hydrateCloudSession();
                if (cancelled) return;
                bindPgnTranslationLifecycle();
                await reconcilePgnTranslationAfterBoot();
              } catch (error) {
                getActiveCloudEngine().noteBackgroundFailure('boot.hydrate', error);
              }
            })();
          },
        });
      } catch (error) {
        if (cancelled) return;
        if (PRODUCT_REHEARSAL || isProductRehearsalRuntime()) {
          try {
            const { recordRehearsalBootFailure } = await import(
              '@/lib/gameLibrary/sqlite/productRehearsalBootstrap.ts'
            );
            recordRehearsalBootFailure(error, {
              stage: 'blocked',
              function:
                error instanceof Error
                  ? error.stack?.split('\n')[1]?.trim() ?? 'bootstrapProductRehearsalWorkspace'
                  : 'bootstrapProductRehearsalWorkspace',
              step: 'boot_catch',
            });
          } catch {
            /* diagnostic best-effort */
          }
        }
        const issue = startupFailure(error);
        setFailure(issue.reason);
        setRecoveryBusy(false);
        setRehearsalBooting(false);
        void SplashScreen.hideAsync().catch(() => {});
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const onRetryRecovery = useCallback(() => {
    if (recoveryBusy) return;
    setRecoveryBusy(true);
    setAttempt((value) => value + 1);
  }, [recoveryBusy]);

  const hideNativeSplash = useCallback(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  const onIntroFinished = useCallback(() => {
    setIntroDone(true);
  }, []);

  if (STORAGE_LAB) {
    return (
      <SafeAreaProvider>
        <ErrorBoundary>
          <View style={[styles.root, { backgroundColor: '#F3F4F6' }]}>
            <StatusBar style="dark" />
            {fontsLoaded || fontError ? <StorageLabScreen /> : null}
          </View>
        </ErrorBoundary>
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
                  <ScrollView style={styles.bootBridge} testID="anychess-boot-bridge">
                    <PhysicalDiagnosticPanel
                      runLabel="Lancer le diagnostic physique"
                      copyLabel="Copier le rapport"
                      copiedLabel="Rapport copié"
                      exportLabel="Exporter le rapport anonymisé"
                      textColor="#FFFFFF"
                      accentColor="#E8B84A"
                      mutedColor="rgba(255,255,255,0.82)"
                    />
                  </ScrollView>
                )}

                {appReady ? <OfflineModelBanner /> : null}
                {appReady ? <AppDialogHost /> : null}

                {rehearsalBooting && !failure ? (
                  <RehearsalBootScreen fontsReady={fontsReady} />
                ) : !introDone && !failure ? (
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
    flexGrow: 1,
    paddingVertical: 48,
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
