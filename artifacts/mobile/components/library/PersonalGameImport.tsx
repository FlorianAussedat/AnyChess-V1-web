/**
 * Lot 08/13C — import personal games (library) + public Chess.com/Lichess fetch.
 * Opening repertoire import stays on /openings/import — never confuse the two.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PgnImportPanel, type PgnImportPayload } from '@/components/library/PgnImportPanel';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import { parseReaderPgn } from '@/lib/gameReader';
import {
  ANALYZER_DRAFT_HANDOFF,
  GAME_LIBRARY_STORAGE_KEY,
  buildAnalyzerHref,
  getActiveGameLibraryStore,
  importPgnGames,
  setParkedAnalyzerDraft,
  UNFILED_GAME_FOLDER_ID,
} from '@/lib/gameLibrary';
import {
  classifyImportPersistError,
  describeGameLibraryStorageBackend,
  dryRunFingerprints,
  formatImportPipelineReport,
  persistPgnImportVerified,
  type ImportPipelineReport,
  type ImportPipelineSource,
} from '@/lib/gameLibrary/importPipeline';
import { presentAppDialog } from '@/lib/ui/appDialogStore';
import { copyToClipboard } from '@/lib/clipboard';
import {
  fetchChessComPublicGamesPgn,
  fetchLichessPublicGamesPgn,
  loadPlatformUsernamePrefs,
  savePlatformUsername,
  type FetchedPublicGame,
  type PublicGamesFetchReason,
} from '@/lib/gameRepertoireAnalysis';

const APP_CLIENT = process.env.EXPO_PUBLIC_APP_CLIENT ?? '';
const SHOW_IMPORT_DIAGNOSTIC =
  (typeof __DEV__ !== 'undefined' && __DEV__) ||
  APP_CLIENT === 'dev' ||
  APP_CLIENT === 'preview';

type PlatformId = 'chesscom' | 'lichess';
type FetchMax = 10 | 20 | 50;

type SelectableGame = FetchedPublicGame & {
  key: string;
  alreadyImported: boolean;
  fingerprint?: string;
};

function fetchErrorKey(
  platform: PlatformId,
  reason: PublicGamesFetchReason,
): string {
  const prefix =
    platform === 'lichess' ? 'parties.lichessFetch' : 'parties.chesscomFetch';
  return `${prefix}.${reason}`;
}

function userColor(
  game: FetchedPublicGame,
  username: string,
): 'white' | 'black' | undefined {
  const u = username.trim().toLowerCase();
  if (game.white?.toLowerCase() === u) return 'white';
  if (game.black?.toLowerCase() === u) return 'black';
  return undefined;
}

function opponentOf(game: FetchedPublicGame, username: string): string | undefined {
  const color = userColor(game, username);
  if (color === 'white') return game.black;
  if (color === 'black') return game.white;
  return game.black ?? game.white;
}

export function PersonalGameImport({ fromOpenings = false }: { fromOpenings?: boolean }) {
  const colors = useColors();
  const { t } = useTranslation();
  const insets = useAppSafeInsets();
  const router = useRouter();
  const [platform, setPlatform] = useState<PlatformId | null>(null);
  const [username, setUsername] = useState('');
  const [maxGames, setMaxGames] = useState<FetchMax>(20);
  const [fetchBusy, setFetchBusy] = useState(false);
  const [fetchStatus, setFetchStatus] = useState<string | null>(null);
  const [saveBusy, setSaveBusy] = useState(false);
  const [selectable, setSelectable] = useState<SelectableGame[] | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [lastImportedId, setLastImportedId] = useState<string | null>(null);
  const [lastDiagnostic, setLastDiagnostic] = useState<ImportPipelineReport | null>(
    null,
  );
  const [diagnosticCopied, setDiagnosticCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const fetchGen = useRef(0);
  const mountedRef = useRef(true);
  const saveLock = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
      fetchGen.current += 1;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (platform == null) return;
    void loadPlatformUsernamePrefs().then((prefs) => {
      if (cancelled) return;
      const remembered =
        platform === 'lichess' ? prefs.lichess : prefs.chesscom;
      // Independent per platform — never keep the other platform's handle.
      setUsername(remembered ?? '');
    });
    return () => {
      cancelled = true;
    };
  }, [platform]);

  const onLoadAnalyzer = useCallback(
    async (payload: PgnImportPayload) => {
      if (payload.kind === 'fen') {
        setParkedAnalyzerDraft({
          fen: payload.fen,
          tab: 'analysis',
        });
      } else {
        const game = payload.games[0];
        if (!game) throw new Error(t('parties.pgnInvalid'));
        const parsed = parseReaderPgn(game.pgnText, { allowEmptyMoves: true });
        if (!parsed.ok) throw new Error(t('parties.pgnInvalid'));
        setParkedAnalyzerDraft({
          pgnText: game.pgnText,
          displayName: game.displayName,
          tab: 'analysis',
        });
      }
      router.replace({
        pathname: '/parties/analyzer',
        params: { draft: ANALYZER_DRAFT_HANDOFF, tab: 'analysis' },
      } as Href);
    },
    [router, t],
  );

  const navigateAfterImport = useCallback(
    (importedIds: string[]): string => {
      try {
        if (importedIds.length === 1) {
          const href = buildAnalyzerHref(importedIds[0]!, { tab: 'analysis' });
          router.replace(href as Href);
          return `analyzer:${importedIds[0]}`;
        }
        router.replace(
          {
            pathname: '/parties',
            params: {
              folder: UNFILED_GAME_FOLDER_ID,
              highlight: importedIds[0]!,
            },
          } as Href,
        );
        return `parties/unfiled:${importedIds[0]}`;
      } catch (error) {
        const classified = classifyImportPersistError(error);
        throw Object.assign(
          error instanceof Error ? error : new Error(classified.message),
          {
            importReport: {
              source: 'unknown' as const,
              received: importedIds.length,
              valid: importedIds.length,
              duplicates: 0,
              invalid: 0,
              expectedSaved: importedIds.length,
              saved: importedIds.length,
              rereadOk: true,
              ids: importedIds,
              failedStep: 'navigate' as const,
              errorKind: 'navigate_failed',
              errorMessage: classified.message,
              storageBackend: describeGameLibraryStorageBackend(),
              storageKey: GAME_LIBRARY_STORAGE_KEY,
            } satisfies ImportPipelineReport,
          },
        );
      }
    },
    [router],
  );

  const onSaveToLibrary = useCallback(
    async (
      payload: PgnImportPayload,
      source: ImportPipelineSource = 'pgn-file',
    ) => {
      if (payload.kind === 'fen') {
        throw new Error(t('parties.fenNotForLibrary'));
      }
      if (saveLock.current) {
        throw new Error(t('parties.importInProgress'));
      }
      saveLock.current = true;
      setSaveBusy(true);
      setDiagnosticCopied(false);
      try {
        await getActiveGameLibraryStore().getSnapshot();
        const chunks = payload.games.map((g) => g.pgnText);
        const pgnText = chunks.join('\n\n');
        const fileName = payload.games[0]?.filename;
        let outcome;
        try {
          outcome = await persistPgnImportVerified({
            store: getActiveGameLibraryStore(),
            pgnText,
            fileName,
            displayNames: Object.fromEntries(
              payload.games.map((g, i) => [i, g.displayName ?? `Game ${i + 1}`]),
            ),
            source,
            receivedCount: payload.games.length,
          });
        } catch (error) {
          const attached = (error as { importReport?: ImportPipelineReport })
            .importReport;
          const classified = classifyImportPersistError(error);
          const report: ImportPipelineReport = attached ?? {
            source,
            received: payload.games.length,
            valid: 0,
            duplicates: 0,
            invalid: 0,
            expectedSaved: 0,
            saved: 0,
            rereadOk: false,
            ids: [],
            failedStep: 'persist',
            errorKind: classified.kind,
            errorMessage: classified.message,
            storageBackend: describeGameLibraryStorageBackend(),
            storageKey: GAME_LIBRARY_STORAGE_KEY,
          };
          setLastDiagnostic(report);
          setFetchStatus(
            `${t(classified.messageKey)}\n${t('parties.importFailedStep', {
              step: report.failedStep ?? 'persist',
            })}`,
          );
          throw new Error(t(classified.messageKey));
        }

        const { result, verifiedIds, existingByFingerprint, report } = outcome;
        setLastDiagnostic(report);

        if (verifiedIds.length === 0) {
          if (result.skippedDuplicates > 0) {
            const fps = dryRunFingerprints(chunks);
            const existing = fps
              .map((fp) => existingByFingerprint.get(fp))
              .find(Boolean);
            if (existing) {
              setFetchStatus(t('parties.platformAlreadyImported'));
              setLastImportedId(existing.id);
              presentAppDialog({
                title: t('parties.duplicateExistsTitle'),
                variant: 'info',
                message: t('parties.duplicateExistsBody'),
                confirmLabel: t('parties.platformOpenAnalysis'),
                onConfirm: () => {
                  router.replace(
                    buildAnalyzerHref(existing.id, { tab: 'analysis' }) as Href,
                  );
                },
              });
              setLastDiagnostic({
                ...report,
                navigation: `analyzer-existing:${existing.id}`,
                failedStep: undefined,
              });
              return { imported: 0, failed: 0, deferred: true as const };
            }
          }
          setFetchStatus(t('parties.importFailed'));
          throw new Error(t('parties.importFailed'));
        }

        setFetchStatus(
          t('parties.libraryImportResult', {
            imported: verifiedIds.length,
            duplicates: result.skippedDuplicates,
            invalid: result.skippedInvalid,
          }),
        );
        setLastImportedId(verifiedIds[0]!);
        try {
          const navigation = navigateAfterImport(verifiedIds);
          setLastDiagnostic({ ...report, navigation, failedStep: undefined });
        } catch (error) {
          const attached = (error as { importReport?: ImportPipelineReport })
            .importReport;
          setLastDiagnostic(
            attached ?? {
              ...report,
              failedStep: 'navigate',
              errorKind: 'navigate_failed',
              errorMessage:
                error instanceof Error ? error.message : 'navigate_failed',
            },
          );
          setFetchStatus(
            `${t('parties.importFailed')}\n${t('parties.importFailedStep', {
              step: 'navigate',
            })}`,
          );
          throw error;
        }
        return {
          imported: verifiedIds.length,
          failed: result.skippedInvalid,
          deferred: true as const,
        };
      } finally {
        saveLock.current = false;
        setSaveBusy(false);
      }
    },
    [navigateAfterImport, router, t],
  );

  const onLoad = useCallback(
    async (payload: PgnImportPayload) => {
      if (payload.kind === 'fen') {
        await onLoadAnalyzer(payload);
        return { deferred: true as const };
      }
      // Heuristic: pasted.pgn filename marks paste path.
      const source: ImportPipelineSource =
        payload.games[0]?.filename === 'pasted.pgn' ? 'pgn-paste' : 'pgn-file';
      return onSaveToLibrary(payload, source);
    },
    [onLoadAnalyzer, onSaveToLibrary],
  );

  const cancelFetch = () => {
    fetchGen.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setFetchBusy(false);
    setFetchStatus(t('parties.platformFetch.cancelled'));
  };

  const fetchGames = async () => {
    if (!platform || !username.trim()) return;
    const activePlatform = platform;
    const activeUser = username.trim();
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const gen = ++fetchGen.current;
    setFetchBusy(true);
    setFetchStatus(null);
    setSelectable(null);
    setSelectedKeys(new Set());
    setLastImportedId(null);
    try {
      const result =
        activePlatform === 'lichess'
          ? await fetchLichessPublicGamesPgn(activeUser, {
              max: maxGames,
              signal: controller.signal,
            })
          : await fetchChessComPublicGamesPgn(activeUser, {
              max: maxGames,
              signal: controller.signal,
            });
      if (!mountedRef.current || gen !== fetchGen.current) return;
      if (!result.ok) {
        setFetchStatus(
          t(fetchErrorKey(activePlatform, result.reason) as never),
        );
        return;
      }
      await savePlatformUsername(activePlatform, activeUser);
      if (!mountedRef.current || gen !== fetchGen.current) return;
      const snap = await getActiveGameLibraryStore().getSnapshot();
      if (!mountedRef.current || gen !== fetchGen.current) return;
      const existing = new Set(snap.games.map((g) => g.fingerprint));
      const rows: SelectableGame[] = [];
      for (const [index, game] of result.games.entries()) {
        const fresh = importPgnGames(game.pgnText);
        if (fresh.imported.length === 0 && fresh.skippedDuplicates === 0) {
          // Invalid / unreadable PGN — never offer for import.
          continue;
        }
        const againstLibrary = importPgnGames(game.pgnText, {
          existingFingerprints: existing,
        });
        const fp =
          fresh.imported[0]?.fingerprint ??
          againstLibrary.imported[0]?.fingerprint;
        const already = againstLibrary.skippedDuplicates > 0;
        rows.push({
          ...game,
          key: `${activePlatform}-${game.platformGameId ?? index}-${fp ?? index}`,
          alreadyImported: already,
          fingerprint: fp,
        });
      }
      if (rows.length === 0) {
        setFetchStatus(
          t(
            fetchErrorKey(
              activePlatform,
              result.partial ? 'server' : 'parse',
            ) as never,
          ),
        );
        return;
      }
      setSelectable(rows);
      setSelectedKeys(
        new Set(rows.filter((r) => !r.alreadyImported).map((r) => r.key)),
      );
      if (rows.every((r) => r.alreadyImported)) {
        setFetchStatus(t('parties.platformFetch.no-new'));
      } else if (result.partial) {
        setFetchStatus(t('parties.platformFetch.partial'));
      }
    } finally {
      if (gen === fetchGen.current) {
        setFetchBusy(false);
        abortRef.current = null;
      }
    }
  };

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectNewOnly = () => {
    if (!selectable) return;
    setSelectedKeys(
      new Set(selectable.filter((g) => !g.alreadyImported).map((g) => g.key)),
    );
  };

  const importSelected = async () => {
    if (!selectable || selectedKeys.size === 0 || saveBusy || saveLock.current)
      return;
    const activePlatform = platform;
    if (!activePlatform) return;
    const chosen = selectable.filter(
      (g) => selectedKeys.has(g.key) && !g.alreadyImported,
    );
    if (chosen.length === 0) {
      setFetchStatus(t('parties.platformFetch.no-new'));
      return;
    }
    saveLock.current = true;
    setSaveBusy(true);
    setFetchStatus(null);
    setDiagnosticCopied(false);
    const source: ImportPipelineSource =
      activePlatform === 'lichess' ? 'lichess' : 'chesscom';
    try {
      await getActiveGameLibraryStore().getSnapshot();
      const pgnText = chosen.map((g) => g.pgnText).join('\n\n');
      let outcome;
      try {
        outcome = await persistPgnImportVerified({
          store: getActiveGameLibraryStore(),
          pgnText,
          fileName: `${username.trim()}-${activePlatform}.pgn`,
          source,
          receivedCount: chosen.length,
        });
      } catch (error) {
        const attached = (error as { importReport?: ImportPipelineReport })
          .importReport;
        const classified = classifyImportPersistError(error);
        const report: ImportPipelineReport = attached ?? {
          source,
          received: chosen.length,
          valid: 0,
          duplicates: 0,
          invalid: 0,
          expectedSaved: 0,
          saved: 0,
          rereadOk: false,
          ids: [],
          failedStep: 'persist',
          errorKind: classified.kind,
          errorMessage: classified.message,
          storageBackend: describeGameLibraryStorageBackend(),
          storageKey: GAME_LIBRARY_STORAGE_KEY,
        };
        setLastDiagnostic(report);
        // Keep the fetched list visible but NEVER hide the failure behind it.
        setFetchStatus(
          `${t(classified.messageKey)}\n${t('parties.importFailedStep', {
            step: report.failedStep ?? 'persist',
          })}`,
        );
        return;
      }

      const { result, verifiedIds, report } = outcome;
      setLastDiagnostic(report);
      if (verifiedIds.length === 0) {
        setFetchStatus(
          result.skippedDuplicates > 0
            ? t('parties.platformFetch.no-new')
            : t('parties.importFailed'),
        );
        return;
      }

      setFetchStatus(
        t('parties.libraryImportResult', {
          imported: verifiedIds.length,
          duplicates: result.skippedDuplicates,
          invalid: result.skippedInvalid,
        }),
      );
      setLastImportedId(verifiedIds[0]!);
      setSelectable(null);
      setSelectedKeys(new Set());
      try {
        const navigation = navigateAfterImport(verifiedIds);
        setLastDiagnostic({ ...report, navigation, failedStep: undefined });
      } catch (error) {
        const attached = (error as { importReport?: ImportPipelineReport })
          .importReport;
        setLastDiagnostic(
          attached ?? {
            ...report,
            failedStep: 'navigate',
            errorKind: 'navigate_failed',
            errorMessage:
              error instanceof Error ? error.message : 'navigate_failed',
          },
        );
        setFetchStatus(
          `${t('parties.importFailed')}\n${t('parties.importFailedStep', {
            step: 'navigate',
          })}`,
        );
      }
    } finally {
      saveLock.current = false;
      setSaveBusy(false);
    }
  };

  const selectedCount = selectedKeys.size;
  const platformLabel =
    platform === 'lichess'
      ? t('parties.platformLichess')
      : t('parties.platformChessCom');

  const maxOptions = useMemo(() => [10, 20, 50] as const, []);

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.root,
        {
          paddingTop: insets.contentTop,
          paddingBottom: insets.contentBottom + 24,
        },
      ]}
      testID="parties-import-screen"
    >
      <ScreenHeader
        title={t(fromOpenings ? 'openings.lot12dGames' : 'parties.importTitle')}
        titleNumberOfLines={2}
        backTestID="parties-import-back"
      />
      {fromOpenings ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/parties' as Href)}
          style={[
            styles.platformRow,
            { borderColor: colors.border, backgroundColor: colors.card },
          ]}
          testID="openings-personal-game-library"
        >
          <Text style={{ color: colors.foreground }}>
            {t('openings.lot12dLibrary')}
          </Text>
          <Text style={{ color: colors.primary }}>›</Text>
        </Pressable>
      ) : null}
      <Text
        style={{ color: colors.mutedForeground, fontSize: 13, lineHeight: 18 }}
      >
        {t('parties.importLibraryNotice')}
      </Text>

      <View
        style={[
          styles.card,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        <PgnImportPanel
          allowFen
          maxGameSelection={40}
          autoCommitSingleGame
          onLoad={onLoad}
        />
        {saveBusy ? <ActivityIndicator color={colors.primary} /> : null}
      </View>

      <Text style={[styles.section, { color: colors.mutedForeground }]}>
        {t('parties.platformSection')}
      </Text>

      {platform == null ? (
        <View style={styles.tileRow}>
          {(['chesscom', 'lichess'] as const).map((id) => (
            <Pressable
              key={id}
              onPress={() => {
                fetchGen.current += 1;
                abortRef.current?.abort();
                abortRef.current = null;
                setFetchBusy(false);
                setPlatform(id);
                setFetchStatus(null);
                setSelectable(null);
                setSelectedKeys(new Set());
              }}
              style={[
                styles.tile,
                { borderColor: colors.border, backgroundColor: colors.card },
              ]}
              testID={`parties-platform-${id}`}
            >
              <Text
                style={{
                  color: colors.foreground,
                  fontFamily: DesignTokens.typography.weightSemiBold,
                  fontSize: 16,
                }}
              >
                {id === 'chesscom'
                  ? t('parties.platformChessCom')
                  : t('parties.platformLichess')}
              </Text>
              <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                {id === 'chesscom'
                  ? t('parties.platformChessComBody')
                  : t('parties.platformLichessBody')}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : (
        <View style={{ gap: 10 }} testID={`parties-platform-form-${platform}`}>
          <Pressable
            onPress={() => {
              fetchGen.current += 1;
              abortRef.current?.abort();
              abortRef.current = null;
              setFetchBusy(false);
              setPlatform(null);
              setSelectable(null);
              setSelectedKeys(new Set());
              setFetchStatus(null);
            }}
            hitSlop={8}
            testID="parties-platform-back"
          >
            <Text style={{ color: colors.primary, fontSize: 13 }}>
              ← {t('parties.platformSection')}
            </Text>
          </Pressable>
          <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
            {platformLabel}
          </Text>
          <TextInput
            value={username}
            onChangeText={setUsername}
            placeholder={t('parties.platformUsernamePlaceholder')}
            placeholderTextColor={colors.mutedForeground}
            autoCapitalize="none"
            autoCorrect={false}
            style={[
              styles.input,
              {
                color: colors.foreground,
                borderColor: colors.border,
                backgroundColor: colors.card,
              },
            ]}
            testID="parties-platform-username"
          />
          <View style={styles.maxRow} testID="parties-platform-max">
            {maxOptions.map((n) => {
              const active = maxGames === n;
              return (
                <Pressable
                  key={n}
                  onPress={() => setMaxGames(n)}
                  style={[
                    styles.maxChip,
                    {
                      backgroundColor: active ? colors.primary : colors.card,
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}
                  testID={`parties-platform-max-${n}`}
                >
                  <Text
                    style={{
                      color: active
                        ? colors.primaryForeground
                        : colors.foreground,
                      fontFamily: DesignTokens.typography.weightSemiBold,
                    }}
                  >
                    {n}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable
            onPress={() => void fetchGames()}
            disabled={fetchBusy || !username.trim()}
            style={[
              styles.primaryBtn,
              {
                backgroundColor: colors.primary,
                opacity: fetchBusy || !username.trim() ? 0.6 : 1,
              },
            ]}
            testID="parties-platform-fetch"
          >
            {fetchBusy ? (
              <ActivityIndicator color={colors.primaryForeground} />
            ) : (
              <Text
                style={{
                  color: colors.primaryForeground,
                  fontFamily: DesignTokens.typography.weightSemiBold,
                }}
              >
                {t('parties.platformFetchAction')}
              </Text>
            )}
          </Pressable>
          {fetchBusy ? (
            <Pressable onPress={cancelFetch} testID="parties-platform-cancel">
              <Text style={{ color: colors.mutedForeground, textAlign: 'center' }}>
                {t('common.cancel')}
              </Text>
            </Pressable>
          ) : null}
          {fetchStatus && !selectable ? (
            <View style={{ gap: 8 }}>
              <Text
                style={{ color: colors.destructive, fontSize: 13 }}
                testID="parties-import-status"
              >
                {fetchStatus}
              </Text>
              <Pressable
                onPress={() => void fetchGames()}
                testID="parties-platform-retry"
              >
                <Text style={{ color: colors.primary }}>
                  {t('parties.platformRetry')}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      )}

      {selectable ? (
        <View style={{ gap: 10 }} testID="parties-fetched-games">
          {fetchStatus ? (
            <View style={{ gap: 8 }} testID="parties-import-status-inline">
              <Text
                style={{ color: colors.destructive, fontSize: 13 }}
                testID="parties-import-status"
              >
                {fetchStatus}
              </Text>
              <Pressable
                onPress={() => void importSelected()}
                disabled={saveBusy || selectedCount === 0}
                testID="parties-platform-retry-import"
              >
                <Text style={{ color: colors.primary }}>
                  {t('parties.platformRetry')}
                </Text>
              </Pressable>
            </View>
          ) : null}
          <View style={styles.selectBar}>
            <Text style={{ color: colors.foreground, flex: 1 }}>
              {t('parties.platformSelectTitle', { count: selectable.length })}
            </Text>
            <Pressable onPress={selectNewOnly} testID="parties-select-new">
              <Text style={{ color: colors.primary, fontSize: 13 }}>
                {t('parties.platformSelectNew')}
              </Text>
            </Pressable>
          </View>
          {selectable.map((game) => {
            const selected = selectedKeys.has(game.key);
            const color = userColor(game, username);
            return (
              <Pressable
                key={game.key}
                onPress={() => {
                  if (game.alreadyImported) return;
                  toggleKey(game.key);
                }}
                style={[
                  styles.gameCard,
                  {
                    borderColor: selected ? colors.primary : colors.border,
                    backgroundColor: selected
                      ? colors.primary + '22'
                      : colors.card,
                    opacity: game.alreadyImported ? 0.55 : 1,
                  },
                ]}
                testID={`parties-fetched-game-${game.key}`}
              >
                <Text
                  style={{
                    color: colors.foreground,
                    fontFamily: DesignTokens.typography.weightSemiBold,
                  }}
                >
                  {opponentOf(game, username) ?? '—'}
                  {color
                    ? ` · ${
                        color === 'white'
                          ? t('openings.statsSide.white')
                          : t('openings.statsSide.black')
                      }`
                    : ''}
                </Text>
                <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                  {[
                    game.playedAtIso?.slice(0, 10),
                    game.result,
                    game.timeControl,
                    game.opening,
                    game.whiteElo && game.blackElo
                      ? `${game.whiteElo}/${game.blackElo}`
                      : undefined,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
                {game.alreadyImported ? (
                  <Text
                    style={{ color: colors.mutedForeground, fontSize: 11 }}
                    testID={`parties-fetched-dup-${game.key}`}
                  >
                    {t('parties.platformAlreadyImported')}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
          <View style={styles.selectBar}>
            <Pressable
              onPress={() => {
                setSelectable(null);
                setSelectedKeys(new Set());
              }}
              testID="parties-fetched-cancel"
            >
              <Text style={{ color: colors.mutedForeground }}>
                {t('common.cancel')}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void importSelected()}
              disabled={selectedCount === 0 || saveBusy}
              style={[
                styles.primaryBtn,
                {
                  flex: 1,
                  backgroundColor: colors.primary,
                  opacity: selectedCount === 0 || saveBusy ? 0.55 : 1,
                },
              ]}
              testID="parties-fetched-import"
            >
              <Text
                style={{
                  color: colors.primaryForeground,
                  fontFamily: DesignTokens.typography.weightSemiBold,
                }}
              >
                {t('parties.importSelectedCount', { count: selectedCount })}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {fetchStatus && selectable == null && platform == null ? (
        <Text
          style={{ color: colors.destructive, fontSize: 13 }}
          testID="parties-import-status"
        >
          {fetchStatus}
        </Text>
      ) : null}

      {SHOW_IMPORT_DIAGNOSTIC && lastDiagnostic ? (
        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.border, gap: 8 },
          ]}
          testID="parties-import-diagnostic"
        >
          <Text
            style={{
              color: colors.foreground,
              fontFamily: DesignTokens.typography.weightSemiBold,
            }}
          >
            {t('parties.importDiagnosticTitle')}
          </Text>
          <Text
            style={{ color: colors.mutedForeground, fontSize: 12 }}
            selectable
          >
            {formatImportPipelineReport(lastDiagnostic)}
          </Text>
          <Pressable
            onPress={() => {
              void copyToClipboard(
                formatImportPipelineReport(lastDiagnostic),
              ).then((ok) => setDiagnosticCopied(ok));
            }}
            style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
            testID="parties-import-diagnostic-copy"
          >
            <Text
              style={{
                color: colors.primaryForeground,
                fontFamily: DesignTokens.typography.weightSemiBold,
              }}
            >
              {diagnosticCopied
                ? t('parties.importDiagnosticCopied')
                : t('parties.importDiagnosticCopy')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {lastImportedId ? (
        <View style={{ gap: 8 }} testID="parties-import-next">
          <Pressable
            onPress={() =>
              router.push(buildAnalyzerHref(lastImportedId, { tab: 'analysis' }) as Href)
            }
            style={[
              styles.primaryBtn,
              { backgroundColor: colors.secondary ?? colors.card },
            ]}
            testID="parties-open-analysis"
          >
            <Text style={{ color: colors.foreground }}>
              {t('parties.platformOpenAnalysis')}
            </Text>
          </Pressable>
          <Pressable
            onPress={() =>
              router.push(
                {
                  pathname: '/parties',
                  params: { folder: UNFILED_GAME_FOLDER_ID },
                } as Href,
              )
            }
            style={[
              styles.primaryBtn,
              { backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1 },
            ]}
            testID="parties-open-library"
          >
            <Text style={{ color: colors.foreground, textAlign: 'center' }}>
              {t('parties.openLibrary')}
            </Text>
          </Pressable>
          <Pressable
            onPress={() =>
              router.push(
                `/parties/analyzer?gameId=${encodeURIComponent(lastImportedId)}&tab=repertoire` as Href,
              )
            }
            testID="parties-open-repertoire-compare"
          >
            <Text style={{ color: colors.primary, textAlign: 'center' }}>
              {t('parties.platformCompareRepertoire')}
            </Text>
          </Pressable>
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    paddingHorizontal: DesignTokens.spacing.screenX,
    gap: 14,
  },
  card: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    padding: 8,
  },
  section: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    marginTop: 4,
  },
  tileRow: { gap: 10 },
  tile: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    gap: 6,
    minHeight: 72,
  },
  platformRow: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: DesignTokens.minTouchTarget,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: DesignTokens.minTouchTarget,
  },
  maxRow: { flexDirection: 'row', gap: 8 },
  maxChip: {
    flex: 1,
    minHeight: DesignTokens.minTouchTarget,
    borderWidth: 1,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtn: {
    minHeight: DesignTokens.minTouchTarget,
    borderRadius: DesignTokens.radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  selectBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  gameCard: {
    borderWidth: 1.5,
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
});
