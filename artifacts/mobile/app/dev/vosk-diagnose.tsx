/**
 * Development Vosk diagnostic screen.
 * Route: /dev/vosk-diagnose — also linked from Paramètres on Dev builds.
 */
import React from 'react';
import { Redirect, Stack } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { VoskTechnicalDiagnostic } from '@/components/speech/VoskTechnicalDiagnostic';
import { DesignTokens } from '@/constants/designTokens';

const IS_DEV =
  (typeof __DEV__ !== 'undefined' && __DEV__) ||
  process.env.EXPO_PUBLIC_APP_CLIENT === 'dev';

export default function VoskDiagnoseScreen() {
  if (!IS_DEV) return <Redirect href="/" />;
  return (
    <View style={styles.root}>
      <Stack.Screen options={{ headerShown: true, title: 'Vosk diagnostic (Dev)' }} />
      <ScrollView contentContainerStyle={styles.content}>
        <VoskTechnicalDiagnostic startOpen />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: {
    padding: DesignTokens.spacing.md,
    gap: DesignTokens.spacing.md,
  },
});
