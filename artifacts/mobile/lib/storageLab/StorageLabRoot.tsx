import React, { useEffect, useMemo, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View } from 'react-native';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from '@expo-google-fonts/inter';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { StorageLabScreen } from '@/components/storageLab/StorageLabScreen.tsx';
import { readStorageLabBootDiagnostics } from './bootDiagnostics.ts';

/**
 * Root component for the dedicated Storage Lab entry.
 * No product providers, migrations, cloud, or recovery screens.
 */
export function StorageLabRoot() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });
  const [diag, setDiag] = useState(() => readStorageLabBootDiagnostics());

  useEffect(() => {
    // Re-read after native modules settle (first paint may already be correct).
    setDiag(readStorageLabBootDiagnostics());
  }, []);

  const ready = Boolean(fontsLoaded || fontError);
  const banner = useMemo(
    () =>
      [
        `entry=${diag.entry}`,
        `package=${diag.androidPackage ?? 'n/d'}`,
        `variant=${diag.anychessVariant ?? 'n/d'}`,
        `vc=${diag.versionCode ?? 'n/d'}`,
        `git=${diag.gitSha ?? 'n/d'}`,
        `clientEnv=${diag.clientEnv || '∅'}`,
      ].join(' · '),
    [diag],
  );

  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <View style={styles.root} testID="storage-lab-root">
          <StatusBar style="dark" />
          <Text style={styles.banner} selectable testID="storage-lab-boot-diagnostics">
            {banner}
          </Text>
          {ready ? <StorageLabScreen /> : null}
        </View>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F3F4F6' },
  banner: {
    paddingHorizontal: 12,
    paddingTop: 48,
    paddingBottom: 6,
    fontSize: 11,
    color: '#374151',
    backgroundColor: '#E5E7EB',
  },
});
