import React from 'react';
import { Stack } from 'expo-router';
import { EclipseFocusThemeProvider } from '@/contexts/EclipseFocusTheme';
import { ANYCHESS_NAVY } from '@/lib/brand/splashTiming';

export default function SqlitePreviewOpeningsLayout() {
  return (
    <EclipseFocusThemeProvider>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: ANYCHESS_NAVY } }} />
    </EclipseFocusThemeProvider>
  );
}
