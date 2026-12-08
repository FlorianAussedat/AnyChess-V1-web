/**
 * Lot 08 — import personal games (library) + optional analyzer load + platform export links.
 * Opening repertoire import stays on /openings/import — never confuse the two.
 */
import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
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
  buildAnalyzerHref,
  gameLibraryStore,
  setParkedAnalyzerDraft,
} from '@/lib/gameLibrary';
import {
  PLATFORM_EXPORT_LINKS,
  fetchLichessPublicGamesPgn,
  platformExportUrl,
} from '@/lib/gameRepertoireAnalysis';

export function PersonalGameImport({ fromOpenings = false }: { fromOpenings?: boolean }) {
  const colors = useColors();
  const { t } = useTranslation();
  const insets = useAppSafeInsets();
  const router = useRouter();
  const [lichessUser, setLichessUser] = useState('');
  const [fetchBusy, setFetchBusy] = useState(false);
  const [fetchStatus, setFetchStatus] = useState<string | null>(null);
  const [saveBusy, setSaveBusy] = useState(false);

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

  const onSaveToLibrary = useCallback(
    async (payload: PgnImportPayload) => {
      if (payload.kind === 'fen') {
        throw new Error(t('parties.fenNotForLibrary'));
      }
      setSaveBusy(true);
      try {
        await gameLibraryStore.getSnapshot();
        // Join selected games back into one text for importPgnText indices.
        const chunks = payload.games.map((g) => g.pgnText);
        const pgnText = chunks.join('\n\n');
        const fileName = payload.games[0]?.filename;
        const result = await gameLibraryStore.importPgnText(pgnText, fileName, {
          displayNames: Object.fromEntries(
            payload.games.map((g, i) => [i, g.displayName ?? `Game ${i + 1}`]),
          ),
        });
        setFetchStatus(
          t('parties.libraryImportResult', {
            imported: result.imported.length,
            duplicates: result.skippedDuplicates,
            invalid: result.skippedInvalid,
          }),
        );
        if (result.imported[0]) {
          const href = buildAnalyzerHref(result.imported[0].id, { tab: 'moves' });
          router.replace(href as Href);
        } else {
          router.replace('/parties' as Href);
        }
      } finally {
        setSaveBusy(false);
      }
    },
    [router, t],
  );

  const onLoad = useCallback(
    async (payload: PgnImportPayload) => {
      // Default: save personal games to the library (Lot 08). FEN stays analyzer-only.
      if (payload.kind === 'fen') {
        await onLoadAnalyzer(payload);
        return;
      }
      await onSaveToLibrary(payload);
    },
    [onLoadAnalyzer, onSaveToLibrary],
  );

  const openPlatform = async (id: 'chesscom' | 'lichess') => {
    const url = platformExportUrl(id);
    if (!url) return;
    try {
      await Linking.openURL(url);
    } catch {
      setFetchStatus(t('parties.platformOpenFailed'));
    }
  };

  const fetchLichess = async () => {
    setFetchBusy(true);
    setFetchStatus(null);
    try {
      const result = await fetchLichessPublicGamesPgn(lichessUser);
      if (!result.ok) {
        setFetchStatus(t(`parties.lichessFetch.${result.reason}` as never));
        return;
      }
      await gameLibraryStore.getSnapshot();
      const imported = await gameLibraryStore.importPgnText(result.pgnText, `${lichessUser}-lichess.pgn`);
      setFetchStatus(
        t('parties.libraryImportResult', {
          imported: imported.imported.length,
          duplicates: imported.skippedDuplicates,
          invalid: imported.skippedInvalid,
        }),
      );
      if (imported.imported[0]) {
        router.replace(buildAnalyzerHref(imported.imported[0].id) as Href);
      }
    } finally {
      setFetchBusy(false);
    }
  };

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
        <Pressable accessibilityRole="button" onPress={() => router.push('/parties' as Href)}
          style={[styles.platformRow, { borderColor: colors.border, backgroundColor: colors.card }]}
          testID="openings-personal-game-library">
          <Text style={{ color: colors.foreground }}>{t('openings.lot12dLibrary')}</Text>
          <Text style={{ color: colors.primary }}>›</Text>
        </Pressable>
      ) : null}
      <Text style={{ color: colors.mutedForeground, fontSize: 13, lineHeight: 18 }}>
        {t('parties.importLibraryNotice')}
      </Text>

      <View
        style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
      >
        <PgnImportPanel allowFen maxGameSelection={40} onLoad={onLoad} />
        {saveBusy ? <ActivityIndicator color={colors.primary} /> : null}
      </View>

      <Text style={[styles.section, { color: colors.mutedForeground }]}>
        {t('parties.platformSection')}
      </Text>
      {PLATFORM_EXPORT_LINKS.map((link) => (
        <Pressable
          key={link.id}
          onPress={() => void openPlatform(link.id)}
          style={[styles.platformRow, { borderColor: colors.border, backgroundColor: colors.card }]}
          testID={`parties-platform-${link.id}`}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
              {t(link.titleKey as never)}
            </Text>
            <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
              {t(link.bodyKey as never)}
            </Text>
          </View>
          <Text style={{ color: colors.primary }}>{t('parties.platformOpen')}</Text>
        </Pressable>
      ))}

      <Text style={[styles.section, { color: colors.mutedForeground }]}>
        {t('parties.lichessFetchTitle')}
      </Text>
      <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
        {t('parties.lichessFetchHint')}
      </Text>
      <TextInput
        value={lichessUser}
        onChangeText={setLichessUser}
        placeholder={t('parties.lichessUsernamePlaceholder')}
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
        testID="parties-lichess-username"
      />
      <Pressable
        onPress={() => void fetchLichess()}
        disabled={fetchBusy || !lichessUser.trim()}
        style={[styles.primaryBtn, { backgroundColor: colors.primary, opacity: fetchBusy ? 0.6 : 1 }]}
        testID="parties-lichess-fetch"
      >
        <Text style={{ color: colors.primaryForeground, fontFamily: 'Inter_600SemiBold' }}>
          {t('parties.lichessFetchAction')}
        </Text>
      </Pressable>

      {fetchStatus ? (
        <Text style={{ color: colors.mutedForeground, fontSize: 13 }} testID="parties-import-status">
          {fetchStatus}
        </Text>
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
  primaryBtn: {
    minHeight: DesignTokens.minTouchTarget,
    borderRadius: DesignTokens.radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
