/**
 * Choose openings PGN export format then hand off to native save/share/copy.
 */
import React from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import type { OpeningExportFormat } from '@/lib/repertoire';

type Props = {
  visible: boolean;
  lineCount: number;
  busy: boolean;
  format: OpeningExportFormat;
  onFormatChange: (format: OpeningExportFormat) => void;
  onCancel: () => void;
  onConfirm: () => void;
};

export function OpeningExportModal({
  visible,
  lineCount,
  busy,
  format,
  onFormatChange,
  onCancel,
  onConfirm,
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View
          style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
          testID="opening-export-modal"
        >
          <Text style={[styles.title, { color: colors.foreground }]}>
            {t('openings.exportTitle')}
          </Text>
          <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
            {t('openings.exportSummary', { count: lineCount })}
          </Text>

          {(
            [
              ['independent', 'openings.exportFormatIndependent'],
              ['multivariant', 'openings.exportFormatMultivariant'],
            ] as const
          ).map(([value, labelKey]) => (
            <Pressable
              key={value}
              disabled={busy}
              onPress={() => onFormatChange(value)}
              style={styles.radioRow}
              testID={`opening-export-format-${value}`}
            >
              <View
                style={[
                  styles.radio,
                  {
                    borderColor: colors.border,
                    backgroundColor: format === value ? colors.primary : 'transparent',
                  },
                ]}
              />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: colors.foreground, fontFamily: 'Inter_500Medium' }}>
                  {t(labelKey)}
                </Text>
                <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                  {t(
                    value === 'independent'
                      ? 'openings.exportFormatIndependentHint'
                      : 'openings.exportFormatMultivariantHint',
                  )}
                </Text>
              </View>
            </Pressable>
          ))}

          <View style={styles.actions}>
            <Pressable onPress={onCancel} disabled={busy} testID="opening-export-cancel">
              <Text style={{ color: colors.mutedForeground }}>{t('common.cancel')}</Text>
            </Pressable>
            <Pressable
              onPress={onConfirm}
              disabled={busy || lineCount === 0}
              style={[
                styles.confirmBtn,
                {
                  backgroundColor: colors.primary,
                  opacity: busy || lineCount === 0 ? 0.5 : 1,
                },
              ]}
              testID="opening-export-confirm"
            >
              {busy ? (
                <ActivityIndicator color={colors.primaryForeground} />
              ) : (
                <Text style={{ color: colors.primaryForeground, fontFamily: 'Inter_600SemiBold' }}>
                  {t('openings.exportConfirm')}
                </Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 20,
  },
  card: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 12 },
  title: { fontSize: 18, fontFamily: 'Inter_600SemiBold' },
  radioRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 6 },
  radio: { width: 16, height: 16, borderRadius: 8, borderWidth: 1, marginTop: 2 },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 16,
    marginTop: 4,
  },
  confirmBtn: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
