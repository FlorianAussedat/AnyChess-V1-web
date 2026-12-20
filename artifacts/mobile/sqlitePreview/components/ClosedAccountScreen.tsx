import React from 'react';
import { ScrollView, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useTranslation } from '@/hooks/useTranslation';
import { PreviewHeader } from './PreviewHeader';

export function ClosedAccountScreen({ title }: { title: string }) {
  const router = useRouter();
  const colors = useColors();
  const insets = useAppSafeInsets();
  const { language } = useTranslation();
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 16, paddingTop: insets.top + 8, gap: 12 }}
      testID="sqlite-preview-account-closed"
    >
      <PreviewHeader title={title} onBack={() => router.back()} />
      <Text style={{ color: colors.foreground, fontSize: 16, lineHeight: 22 }}>
        {language === 'fr'
          ? 'Les comptes, la synchronisation et les sauvegardes personnelles restent fermés sur cette base SQLite indépendante.'
          : 'Accounts, sync, and personal backups stay closed on this independent SQLite base.'}
      </Text>
    </ScrollView>
  );
}
