import { Stack } from 'expo-router';
import { View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { EclipseFocusThemeProvider } from '@/contexts/EclipseFocusTheme';

/**
 * Nested navigator for the Openings mode:
 *   hub → training / review / learn / manage → play / continue / study.
 * Lot 12B wraps the stack in Éclipse Focus so nested routes, contentStyle,
 * and shared components under this tree pick up the pilot palette only.
 */
function OpeningsStack() {
  const colors = useColors();
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }} testID="openings-eclipse-root">
      <Stack
        screenOptions={{
          headerShown: false,
          // Keep nested routes on the active theme surface (Éclipse) so RN Web
          // and Android do not flash a system white/gray behind screen content.
          contentStyle: { backgroundColor: colors.background },
          animation: 'fade',
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="training" />
        <Stack.Screen name="review" />
        <Stack.Screen name="learn" />
        <Stack.Screen name="manage" />
        <Stack.Screen name="import" />
        <Stack.Screen name="personal-games" />
        <Stack.Screen name="study" />
        <Stack.Screen name="annotate" />
        <Stack.Screen name="[folderId]" />
        <Stack.Screen name="folder-sheet" />
        <Stack.Screen name="play" />
        <Stack.Screen name="continue" />
        <Stack.Screen name="stats" />
        <Stack.Screen name="stats-line" />
        <Stack.Screen name="score-line" />
        <Stack.Screen name="stats-attempt" />
        <Stack.Screen name="tree" />
        <Stack.Screen name="community/index" />
        <Stack.Screen name="community/[publicationId]" />
        <Stack.Screen name="community/preview" />
        <Stack.Screen name="community/publish" />
        <Stack.Screen name="community/mine" />
      </Stack>
    </View>
  );
}

export default function OpeningsLayout() {
  return (
    <EclipseFocusThemeProvider>
      <OpeningsStack />
    </EclipseFocusThemeProvider>
  );
}
