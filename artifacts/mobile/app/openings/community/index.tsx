/**
 * Lot 11 — Community repertoire catalog (functional Éclipse shell).
 * Visual polish deferred to lot 12 / Codex.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  seedDemoCommunityCatalog,
  type CommunityLanguage,
  type CommunityPublicationMeta,
  type CommunitySide,
  type CommunitySort,
  MemoryCommunityRemote,
} from '@/lib/communityRepertoires';

type SideFilter = CommunitySide | 'all';

export default function CommunityCatalogScreen() {
  const { t } = useTranslation();
  const colors = useColors();
  const insets = useAppSafeInsets();
  const router = useRouter();

  const [search, setSearch] = useState('');
  const [side, setSide] = useState<SideFilter>('all');
  const [language, setLanguage] = useState<CommunityLanguage | 'all'>('all');
  const [sort, setSort] = useState<CommunitySort>('popular');
  const [items, setItems] = useState<CommunityPublicationMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [empty, setEmpty] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const remote = getCommunityRemote();
      if (remote instanceof MemoryCommunityRemote) {
        seedDemoCommunityCatalog(remote);
      }
      const page = await remote.listCatalog({
        search,
        side,
        language,
        sort,
        offset: 0,
        limit: 30,
      });
      setItems(page.items);
      setEmpty(page.items.length === 0);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [search, side, language, sort]);

  useEffect(() => {
    void load();
  }, [load]);

  const filters = useMemo(
    () =>
      [
        { id: 'all' as const, label: t('community.filterAll') },
        { id: 'white' as const, label: t('community.filterWhite') },
        { id: 'black' as const, label: t('community.filterBlack') },
      ] as const,
    [t],
  );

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

      {loading ? (
        <View style={styles.centered} testID="community-loading">
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : error ? (
        <View style={styles.centered} testID="community-error">
          <Text style={{ color: colors.destructive }}>{t('community.loadError')}</Text>
          <Text style={{ color: colors.mutedForeground, marginTop: 6 }}>{error}</Text>
        </View>
      ) : empty ? (
        <View style={styles.centered} testID="community-empty">
          <Text style={{ color: colors.mutedForeground }}>{t('community.empty')}</Text>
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
                        item.side === 'white' ? '#3B82F6' : '#D97706',
                    },
                  ]}
                >
                  <Ionicons
                    name={item.side === 'white' ? 'shield-outline' : 'flash-outline'}
                    size={22}
                    color="#fff"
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
                {item.hasPgnComments ? (
                  <Text style={[styles.tag, { color: '#34D399' }]}>
                    {t('community.tagComments')}
                  </Text>
                ) : null}
                {item.hasFolderSheets ? (
                  <Text style={[styles.tag, { color: '#60A5FA' }]}>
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
          <Text style={[styles.mockNote, { color: colors.mutedForeground }]}>
            {t('community.mockNote')}
          </Text>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingHorizontal: DesignTokens.spacing.xl - 2,
    gap: 10,
  },
  title: {
    fontSize: 24,
    fontFamily: DesignTokens.typography.weightBold,
  },
  lead: { fontSize: 14, marginBottom: 4 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  searchInput: { flex: 1, fontSize: 15, padding: 0 },
  filters: { gap: 8, paddingVertical: 4 },
  pill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  sortRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    alignItems: 'center',
  },
  list: { gap: 12, paddingBottom: 24 },
  card: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
  },
  cardHeader: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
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
  tag: {
    fontSize: 12,
    fontWeight: '600',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  cta: {
    marginTop: 12,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  mockNote: { fontSize: 11, textAlign: 'center', marginTop: 8 },
});
