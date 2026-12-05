import { Stack } from 'expo-router';
import { useColors } from '@/hooks/useColors';

/**
 * Nested navigator for the Openings mode:
 *   hub → review / learn / manage → play / continue / study.
 */
export default function OpeningsLayout() {
  const colors = useColors();
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="review" />
      <Stack.Screen name="learn" />
      <Stack.Screen name="manage" />
      <Stack.Screen name="import" />
      <Stack.Screen name="study" />
      <Stack.Screen name="annotate" />
      <Stack.Screen name="[folderId]" />
      <Stack.Screen name="play" />
      <Stack.Screen name="continue" />
      <Stack.Screen name="stats" />
      <Stack.Screen name="stats-line" />
      <Stack.Screen name="stats-attempt" options={{ contentStyle: { backgroundColor: colors.background } }} />
      <Stack.Screen name="tree" />
    </Stack>
  );
}
