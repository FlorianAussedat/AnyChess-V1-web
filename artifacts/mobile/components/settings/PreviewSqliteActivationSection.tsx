/**
 * Preview-only, device-local SQLite arming. Default disarmed.
 * Compile-time flags stay OFF; this record can later enable migration
 * without producing a new APK. Hidden on Stable / Dev / Lab.
 */
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import { confirmAction } from '@/lib/openings/confirmAction';
import { rawAsyncKeyValueStorage } from '@/lib/storage/AsyncKeyValueStorage';
import {
  isPreviewAppClient,
  loadPreviewLibrarySqliteActivation,
  previewLibrarySqliteActivationSnapshot,
  setPreviewLibrarySqliteActivation,
} from '@/lib/gameLibrary/sqlite/previewLibrarySqliteActivation';

export function PreviewSqliteActivationSection() {
  const colors = useColors();
  const { t } = useTranslation();
  const preview = isPreviewAppClient();
  const [armed, setArmed] = useState(false);
  const [restartHint, setRestartHint] = useState(false);

  useEffect(() => {
    if (!preview) return;
    let cancelled = false;
    void loadPreviewLibrarySqliteActivation(rawAsyncKeyValueStorage).then((record) => {
      if (!cancelled) setArmed(record.migrate === true);
    });
    return () => {
      cancelled = true;
    };
  }, [preview]);

  if (!preview) return null;

  const persist = async (migrate: boolean) => {
    const current = previewLibrarySqliteActivationSnapshot();
    await setPreviewLibrarySqliteActivation(rawAsyncKeyValueStorage, {
      migrate,
      sync: current.sync,
    });
    setArmed(migrate);
    setRestartHint(true);
  };

  return (
    <View testID="preview-sqlite-activation">
      <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
        {t('settings.previewSqliteSection')}
      </Text>
      <Text style={[styles.hint, { color: colors.mutedForeground }]}>
        {t('settings.previewSqliteHint')}
      </Text>
      <Text
        style={[styles.status, { color: colors.foreground }]}
        testID="preview-sqlite-activation-status"
      >
        {armed
          ? t('settings.previewSqliteMigrateArmed')
          : t('settings.previewSqliteMigrateOff')}
      </Text>
      {armed ? (
        <Pressable
          testID="preview-sqlite-disarm"
          onPress={() => {
            void persist(false);
          }}
          style={({ pressed }) => [
            styles.btn,
            { borderColor: colors.border, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Text style={{ color: colors.mutedForeground }}>
            {t('settings.previewSqliteDisarm')}
          </Text>
        </Pressable>
      ) : (
        <Pressable
          testID="preview-sqlite-arm-migrate"
          onPress={() => {
            confirmAction(
              t('settings.previewSqliteArmMigrateTitle'),
              t('settings.previewSqliteArmMigrateBody'),
              () => {
                void persist(true);
              },
            );
          }}
          style={({ pressed }) => [
            styles.btn,
            { borderColor: colors.border, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Text style={{ color: colors.foreground }}>
            {t('settings.previewSqliteArmMigrate')}
          </Text>
        </Pressable>
      )}
      {restartHint ? (
        <Text style={[styles.hint, { color: colors.mutedForeground }]}>
          {t('settings.previewSqliteRestart')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  sectionLabel: {
    marginTop: 18,
    marginBottom: 8,
    fontSize: 12,
    fontFamily: DesignTokens.typography.weightSemiBold,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  hint: {
    fontSize: 13,
    marginBottom: 8,
    lineHeight: 18,
  },
  status: {
    fontSize: 15,
    marginBottom: 10,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  btn: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.sm,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
});
