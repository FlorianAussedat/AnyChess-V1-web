/**
 * Native and JS identity — independent of SQLite attach, restore barrier, or
 * product route. Missing reads stay "indisponible".
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { formatIdentityValue } from '@/lib/gameLibrary/sqlite/rehearsalBuildIdentityCore.ts';
import type { RehearsalBuildIdentity } from '@/lib/gameLibrary/sqlite/rehearsalBuildIdentity.ts';

export function RehearsalIdentityCard({
  identity,
  compact = false,
}: {
  identity: RehearsalBuildIdentity | null;
  compact?: boolean;
}) {
  const mismatch = identity?.identityMismatch;
  return (
    <View style={compact ? styles.compact : styles.card} testID="rehearsal-identity-card">
      <Text style={styles.title}>Identité</Text>
      <Row label="versionCode natif" value={formatIdentityValue(identity?.nativeVersionCode)} />
      <Row label="SHA build natif" value={formatIdentityValue(identity?.nativeGitSha)} />
      <Row label="SHA JS config" value={formatIdentityValue(identity?.jsGitSha)} />
      <Row
        label="SHA bundle JS"
        value={formatIdentityValue(
          identity?.jsBundleSha256Executed ?? identity?.jsBundleSha256Packed,
        )}
      />
      <Row label="Origine bundle" value={formatIdentityValue(identity?.bundleOriginDetail)} />
      <Row
        label="Cohérence"
        value={mismatch ? 'écart natif / JS' : identity ? 'natif = JS' : 'indisponible'}
      />
    </View>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value} selectable>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 10,
    padding: 12,
    gap: 6,
  },
  compact: { gap: 4 },
  title: { color: '#E8B84A', fontSize: 13, fontWeight: '700' },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  label: { color: 'rgba(255,255,255,0.55)', fontSize: 12 },
  value: { color: '#fff', fontSize: 12, flexShrink: 1, textAlign: 'right' },
});
