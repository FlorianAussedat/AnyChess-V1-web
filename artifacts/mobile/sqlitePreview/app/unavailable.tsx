import React from 'react';
import { ScrollView, Text } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import type { MessageKey } from '@/lib/i18n/messages';
import { PreviewHeader } from '../components/PreviewHeader';
import { useGuestCopy } from '../components/useGuestCopy';

export function UnavailableMode({ modeId }: { modeId: string }) {
  const router = useRouter();
  const colors = useColors();
  const insets = useAppSafeInsets();
  const { language, t } = useGuestCopy();
  const title = t(`modes.${modeId}.title` as MessageKey);
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 16, paddingTop: insets.top + 8, gap: 12 }}
      testID={`unavailable-${modeId}`}
    >
      <PreviewHeader title={title} onBack={() => router.back()} />
      <Text style={{ color: colors.foreground, fontSize: 16, lineHeight: 22 }}>
        {language === 'fr'
          ? 'Ce mode reste celui d’AnyChess. Il sera rebranché sur cette base SQLite sans revenir à l’ancien stockage.'
          : 'This mode stays the AnyChess mode. It will be reconnected on this SQLite base without returning to the old storage.'}
      </Text>
    </ScrollView>
  );
}

export default function UnavailableRoute() {
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  return <UnavailableMode modeId={mode ?? 'blind'} />;
}
