import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { isProductRehearsalRuntime } from '@/lib/gameLibrary/sqlite/productRehearsalRuntime.ts';

/** Persistent identity strip — only on the isolated rehearsal package. */
export function RehearsalBanner() {
  const router = useRouter();
  if (!isProductRehearsalRuntime()) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="ouvrir la console"
      accessibilityHint="Ouvre la console de recette Storage Rehearsal"
      onPress={() => router.push('/rehearsal')}
      style={styles.banner}
      testID="rehearsal-banner"
    >
      <Text style={styles.title}>Recette — données synthétiques</Text>
      <Text style={styles.sub}>AnyChess Storage Rehearsal · ouvrir la console</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: '#7A1F1F',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.2)',
  },
  title: {
    color: '#FFF7E8',
    fontSize: 14,
    fontWeight: '700',
  },
  sub: {
    color: 'rgba(255,247,232,0.82)',
    fontSize: 12,
    marginTop: 2,
  },
});
