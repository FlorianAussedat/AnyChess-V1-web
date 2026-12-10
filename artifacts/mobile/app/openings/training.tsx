/**
 * Lot 13C ter — Programme du jour / Mon entraînement removed from product UI.
 * Legacy deep links redirect to Réviser le répertoire (Intelligent engine lives there).
 */
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';

export default function OpeningsTrainingRedirect() {
  const router = useRouter();
  const colors = useColors();

  useEffect(() => {
    router.replace('/openings/review' as Href);
  }, [router]);

  return (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.background,
      }}
      testID="openings-training-redirect"
    >
      <ActivityIndicator color={colors.primary} />
    </View>
  );
}
