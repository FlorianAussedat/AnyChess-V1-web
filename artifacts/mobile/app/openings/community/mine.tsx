/**
 * Lot 11 — manage my community publications.
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useColors } from '@/hooks/useColors';
import { useCloudAccount } from '@/hooks/useCloudAccount';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import { confirmAction } from '@/lib/openings/confirmAction';
import {
  getCommunityRemote,
  withdrawCommunityPublication,
  type CommunityPublicationMeta,
} from '@/lib/communityRepertoires';

export default function CommunityMineScreen() {
  const { t } = useTranslation();
  const colors = useColors();
  const insets = useAppSafeInsets();
  const router = useRouter();
  const cloud = useCloudAccount();
  const [items, setItems] = useState<CommunityPublicationMeta[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!cloud.user?.id) {
      setItems([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const list = await getCommunityRemote().listMine(cloud.user.id);
      setItems(list);
    } finally {
      setLoading(false);
    }
  }, [cloud.user?.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const onWithdraw = (id: string) => {
    confirmAction(
      t('community.withdraw'),
      t('community.withdrawConfirm'),
      () => {
        void (async () => {
          await withdrawCommunityPublication({
            authorId: cloud.user?.id ?? null,
            remote: getCommunityRemote(),
            publicationId: id,
          });
          await load();
        })();
      },
      { destructive: true, confirmLabel: t('community.withdraw') },
    );
  };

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
      testID="community-mine-root"
    >
      <ScreenHeader backTestID="community-mine-back" />
      <Text style={[styles.title, { color: colors.foreground }]}>
        {t('community.myPublications')}
      </Text>
      {!cloud.user ? (
        <Text style={{ color: colors.mutedForeground }}>{t('community.signInRequired')}</Text>
      ) : loading ? (
        <ActivityIndicator color={colors.primary} />
      ) : items.length === 0 ? (
        <Text style={{ color: colors.mutedForeground }} testID="community-mine-empty">
          {t('community.mineEmpty')}
        </Text>
      ) : (
        <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
          {items.map((item) => (
            <View
              key={item.id}
              style={[styles.row, { borderBottomColor: colors.border }]}
              testID={`community-mine-${item.id}`}
            >
              <Text
                style={{
                  color: colors.foreground,
                  fontFamily: DesignTokens.typography.weightSemiBold,
                  fontSize: 16,
                }}
              >
                {item.title}
              </Text>
              <Text style={{ color: colors.mutedForeground, marginTop: 4, fontSize: 13 }}>
                v{item.version}
                {item.withdrawnAtIso ? ` · ${t('community.withdrawn')}` : ''}
                {` · ${item.downloadCount} ↓`}
              </Text>
              <View style={styles.actions}>
                <Pressable
                  onPress={() =>
                    router.push(`/openings/community/${item.id}` as Href)
                  }
                  style={styles.actionHit}
                >
                  <Text style={{ color: colors.primary }}>{t('community.viewPublication')}</Text>
                </Pressable>
                {!item.withdrawnAtIso ? (
                  <Pressable
                    testID={`community-mine-update-${item.id}`}
                    onPress={() =>
                      router.push(
                        `/openings/manage?communityPublicationId=${encodeURIComponent(item.id)}` as Href,
                      )
                    }
                    style={styles.actionHit}
                  >
                    <Text style={{ color: colors.primary }}>
                      {t('community.updatePublication')}
                    </Text>
                  </Pressable>
                ) : null}
                {!item.withdrawnAtIso ? (
                  <Pressable onPress={() => onWithdraw(item.id)} style={styles.actionHit}>
                    <Text style={{ color: colors.destructive }}>{t('community.withdraw')}</Text>
                  </Pressable>
                ) : null}
              </View>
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
    gap: 10,
  },
  title: {
    fontSize: 22,
    fontFamily: DesignTokens.typography.weightBold,
  },
  row: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 14,
    gap: 2,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
  },
  actionHit: {
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
    paddingRight: 8,
  },
});
