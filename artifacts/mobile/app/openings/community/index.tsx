/**
 * Lot 11 / 12B — Community repertoire catalog (Éclipse Focus).
 * Never seeds fake publications into the real catalog.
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
import { Ionicons } from '@expo/vector-icons';
import { useRouter, type Href } from 'expo-router';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import {
  getCommunityRemote,
  type CommunityCatalogState,
  type CommunityLanguage,
  type CommunityPublicationMeta,
  type CommunitySide,
  type CommunitySort,
} from '@/lib/communityRepertoires';
import { flushPendingDownloadCounts } from '@/lib/communityRepertoires';
import { useCloudAccount } from '@/hooks/useCloudAccount';

type SideFilter = CommunitySide | 'all';

export default function CommunityCatalogScreen() {
  const { t } = useTranslation();
  const colors = useColors();
  const insets = useAppSafeInsets();
  const router = useRouter();
  const cloud = useCloudAccount();

  const [search, setSearch] = useState('');
  const [side, setSide] = useState<SideFilter>('all');
  const [language, setLanguage] = useState<CommunityLanguage | 'all'>('all');
  const [sort, setSort] = useState<CommunitySort>('popular');
  const request = useRef(0);
  const [resolvedOwner, setResolvedOwner] = useState<string | null>(null);
  const owner = cloud.user?.id ?? null;
  const [items, setItems] = useState<CommunityPublicationMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [catalogState, setCatalogState] = useState<CommunityCatalogState | null>(null);

  const load = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    try {
      if (owner) {
        void flushPendingDownloadCounts({
          remote: getCommunityRemote(),
          userId: owner,
        });
      }
      const remote = getCommunityRemote();
      const query = { search, side, language, sort, offset: 0, limit: 30 };
      const state = remote.loadCatalog
        ? await remote.loadCatalog(query)
        : (() => {
            return remote.listCatalog(query).then((page) =>
              page.items.length === 0
                ? ({ kind: 'empty', page } as CommunityCatalogState)
                : ({ kind: 'ok', page } as CommunityCatalogState),
            );
          })();
      const resolved = state instanceof Promise ? await state : state;
      if (id !== request.current) return;
      setResolvedOwner(owner);
      setCatalogState(resolved.kind === 'not-signed-in' && owner ? { kind: 'session-expired' } : resolved);
      if (resolved.kind === 'ok' || resolved.kind === 'empty') {
        setItems(resolved.page.items);
      } else {
        setItems([]);
      }
    } catch (e) {
      if (id !== request.current) return;
      setResolvedOwner(owner);
      setCatalogState({
        kind: 'server-error',
        detail: e instanceof Error ? e.message : String(e),
      });
      setItems([]);
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [search, side, language, sort, owner]);

  useEffect(() => {
    if (!cloud.sessionReady) return;
    void load();
    return () => { request.current += 1; };
  }, [cloud.sessionReady, load]);

  const filters = useMemo(
    () =>
      [
        { id: 'all' as const, label: t('community.filterAll') },
        { id: 'white' as const, label: t('community.filterWhite') },
        { id: 'black' as const, label: t('community.filterBlack') },
      ] as const,
    [t],
  );

  const statusMessage = (() => {
    if (!catalogState) return null;
    switch (catalogState.kind) {
      case 'not-signed-in':
        return t('community.catalogNotSignedIn');
      case 'session-expired':
        return t('community.catalogExpired');
      case 'unconfigured':
        return t('community.catalogUnconfigured');
      case 'migration-unavailable':
        return t('community.catalogMigrationUnavailable');
      case 'offline':
        return t('community.catalogOffline');
      case 'server-error':
        return t('community.loadError');
      case 'empty':
        return t('community.empty');
      default:
        return null;
    }
  })();

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: colors.background,
          paddingTop: insets.contentTop,
          paddingBottom: insets.contentBottom,
        },
      ]}
      testID="community-catalog-root"
    >
      <ScreenHeader backTestID="community-catalog-back" />
      <Text style={[styles.title, { color: colors.foreground }]}>
        {t('community.title')}
      </Text>
      <Text style={[styles.lead, { color: colors.mutedForeground }]}>
        {t('community.lead')}
      </Text>

      <View
        style={[
          styles.searchBox,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        <Ionicons name="search" size={18} color={colors.mutedForeground} />
        <TextInput
          testID="community-search"
          value={search}
          onChangeText={setSearch}
          placeholder={t('community.searchPlaceholder')}
          placeholderTextColor={colors.mutedForeground}
          style={[styles.searchInput, { color: colors.foreground }]}
        />
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0 }}
        contentContainerStyle={styles.filters}
      >
        {filters.map((f) => {
          const active = side === f.id;
          return (
            <Pressable
              key={f.id}
              testID={`community-filter-${f.id}`}
              onPress={() => setSide(f.id)}
              style={[
                styles.pill,
                {
                  backgroundColor: active ? colors.primary : colors.card,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                style={{
                  color: active ? colors.primaryForeground : colors.foreground,
                  fontWeight: '600',
                  fontSize: 13,
                }}
              >
                {f.label}
              </Text>
            </Pressable>
          );
        })}
        <Pressable
          testID="community-filter-fr"
          onPress={() => setLanguage((l) => (l === 'fr' ? 'all' : 'fr'))}
          style={[
            styles.pill,
            {
              backgroundColor: language === 'fr' ? colors.primary : colors.card,
              borderColor: colors.border,
            },
          ]}
        >
          <Text
            style={{
              color:
                language === 'fr' ? colors.primaryForeground : colors.foreground,
              fontWeight: '600',
              fontSize: 13,
            }}
          >
            {t('community.filterFrench')}
          </Text>
        </Pressable>
      </ScrollView>

      <View style={styles.sortRow}>
        {(
          [
            ['popular', 'community.sortPopular'],
            ['newest', 'community.sortNewest'],
            ['updated', 'community.sortUpdated'],
          ] as const
        ).map(([id, key]) => (
          <Pressable key={id} onPress={() => setSort(id)} testID={`community-sort-${id}`}>
            <Text
              style={{
                color: sort === id ? colors.primary : colors.mutedForeground,
                fontSize: 12,
                fontWeight: sort === id ? '700' : '500',
              }}
            >
              {t(key)}
            </Text>
          </Pressable>
        ))}
        <Pressable
          testID="community-mine-link"
          onPress={() => router.push('/openings/community/mine' as Href)}
        >
          <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '600' }}>
            {t('community.myPublications')}
          </Text>
        </Pressable>
      </View>

      {owner ? <Text style={{ color: colors.masteryAcquired ?? colors.foreground }}>{t('community.catalogAccount')}</Text> : null}
      {!cloud.sessionReady || loading || resolvedOwner !== owner ? (
        <View style={styles.centered} testID="community-loading">
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : statusMessage && items.length === 0 ? (
        <View
          style={styles.centered}
          testID={
            catalogState?.kind === 'empty'
              ? 'community-empty'
              : catalogState?.kind === 'migration-unavailable'
                ? 'community-migration-unavailable'
                : catalogState?.kind === 'not-signed-in'
                  ? 'community-not-signed-in'
                  : catalogState?.kind === 'offline'
                    ? 'community-offline'
                    : 'community-error'
          }
        >
          <Text
            style={{
              color:
                catalogState?.kind === 'empty'
                  ? colors.mutedForeground
                  : colors.destructive,
            }}
          >
            {statusMessage}
          </Text>
          {catalogState?.kind !== 'empty' && catalogState?.kind !== 'not-signed-in' ? (
            <Pressable accessibilityRole="button" onPress={() => void load()}
              style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 }}
              testID="community-retry">
              <Text style={{ color: colors.primary }}>{t('common.retry')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          testID="community-list"
        >
          {items.map((item) => (
            <View
              key={item.id}
              style={[
                styles.card,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}
              testID={`community-card-${item.id}`}
            >
              <View style={styles.cardHeader}>
                <View
                  style={[
                    styles.icon,
                    {
                      backgroundColor:
                        item.side === 'white'
                          ? colors.masteryLearning ?? '#79A7DC'
                          : colors.primary,
                    },
                  ]}
                >
                  <Ionicons
                    name={item.side === 'white' ? 'shield-outline' : 'flash-outline'}
                    size={22}
                    color={colors.primaryForeground}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.cardTitle, { color: colors.foreground }]}>
                    {item.title}
                  </Text>
                  <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                    {t('community.byAuthorSide', {
                      author: item.publicAuthorName,
                      side:
                        item.side === 'white'
                          ? t('community.sideWhite')
                          : t('community.sideBlack'),
                    })}
                  </Text>
                </View>
                <View style={styles.downloads}>
                  <Ionicons
                    name="download-outline"
                    size={14}
                    color={colors.mutedForeground}
                  />
                  <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                    {item.downloadCount}
                  </Text>
                </View>
              </View>
              <Text style={{ color: colors.mutedForeground, marginTop: 8, fontSize: 13 }}>
                {item.description}
              </Text>
              <View style={styles.tags}>
                <Text style={[styles.tag, { color: colors.mutedForeground }]}>
                  {t('community.lineCount', { count: item.lineCount })}
                </Text>
                <Text style={[styles.tag, { color: colors.mutedForeground }]}>
                  {t('community.metaUpdated', {
                    date: (item.updatedAtIso || '').slice(0, 10),
                    version: item.version,
                  })}
                </Text>
                {item.hasPgnComments ? (
                  <Text
                    style={[
                      styles.tag,
                      { color: colors.masteryAcquired ?? '#53BA90' },
                    ]}
                  >
                    {t('community.tagComments')}
                    {typeof item.commentCoverage === 'number'
                      ? ` (${Math.round(item.commentCoverage * 100)}%)`
                      : ''}
                  </Text>
                ) : null}
                {item.hasFolderSheets ? (
                  <Text
                    style={[
                      styles.tag,
                      { color: colors.masteryLearning ?? '#79A7DC' },
                    ]}
                  >
                    {t('community.tagSheets')}
                  </Text>
                ) : null}
              </View>
              <Pressable
                testID={`community-explore-${item.id}`}
                onPress={() =>
                  router.push(`/openings/community/${item.id}` as Href)
                }
                style={[styles.cta, { backgroundColor: colors.primary }]}
              >
                <Text style={{ color: colors.primaryForeground, fontWeight: '700' }}>
                  {t('community.explore')}
                </Text>
              </Pressable>
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingHorizontal: DesignTokens.spacing.xl - 2,
  },
  title: {
    fontSize: 24,
    fontFamily: DesignTokens.typography.weightBold,
  },
  lead: {
    marginTop: 2,
    marginBottom: 8,
    fontSize: 13,
    lineHeight: 18,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    gap: 8,
    height: 40,
  },
  searchInput: { flex: 1, fontSize: 15 },
  filters: { gap: 8, paddingVertical: 6, alignItems: 'center' },
  pill: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
    minHeight: 32,
    justifyContent: 'center',
  },
  sortRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 6,
    marginTop: 2,
    alignItems: 'center',
  },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  list: { gap: 12, paddingBottom: 32 },
  card: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
  },
  cardHeader: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  icon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: {
    fontSize: 17,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  downloads: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  tag: { fontSize: 12 },
  cta: {
    marginTop: 12,
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
});
