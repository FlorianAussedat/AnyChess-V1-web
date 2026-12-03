/**
 * Global confirmation before multivariant openings PGN import.
 * Side / folder / duplicate policy — not per-variant manual picking.
 */
import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { RepertoireSidePicker } from '@/components/RepertoireSidePicker';
import type { OpeningImportDuplicatePolicy, OpeningPgnImportPlan } from '@/lib/repertoire';
import type { RepertoireSide } from '@/lib/repertoire';

type Props = {
  visible: boolean;
  plan: OpeningPgnImportPlan | null;
  destinationLabel: string;
  importSide: RepertoireSide | null;
  onImportSideChange: (side: RepertoireSide) => void;
  showSidePicker: boolean;
  duplicatePolicy: OpeningImportDuplicatePolicy;
  onDuplicatePolicyChange: (policy: OpeningImportDuplicatePolicy) => void;
  subfolderPerGame: boolean;
  onSubfolderPerGameChange: (value: boolean) => void;
  showSubfolderOption: boolean;
  /** Optional overrides for suggested display names (keyed by planned line key). */
  nameOverrides?: ReadonlyMap<string, string>;
  onNameOverrideChange?: (key: string, name: string) => void;
  busy: boolean;
  /** Persist/quota errors must surface here — formError on the parent is easy to miss. */
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
  onPickDestination: () => void;
};

export function OpeningImportConfirmModal({
  visible,
  plan,
  destinationLabel,
  importSide,
  onImportSideChange,
  showSidePicker,
  duplicatePolicy,
  onDuplicatePolicyChange,
  subfolderPerGame,
  onSubfolderPerGameChange,
  showSubfolderOption,
  nameOverrides,
  onNameOverrideChange,
  busy,
  error = null,
  onCancel,
  onConfirm,
  onPickDestination,
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  if (!plan) return null;

  const importable =
    duplicatePolicy === 'skip'
      ? plan.importableWhenSkippingDuplicates.length
      : duplicatePolicy === 'import'
        ? plan.lines.filter((l) => l.identity && l.identity.mainlineSans.length > 0).length
        : 0;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
          testID="opening-import-confirm-modal"
        >
          <Text style={[styles.title, { color: colors.foreground }]}>
            {t('openings.importConfirmTitle')}
          </Text>
          <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
            <Text style={[styles.summary, { color: colors.mutedForeground }]}>
              {t('openings.importConfirmSummary', {
                games: plan.gamesDetected,
                lines: plan.linesDetected,
                duplicates: plan.duplicateCount,
                invalid: plan.invalidCount,
                destination: destinationLabel,
              })}
            </Text>

            <Pressable
              onPress={onPickDestination}
              disabled={busy}
              style={[styles.destBtn, { borderColor: colors.border }]}
              testID="opening-import-confirm-destination"
            >
              <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                {t('openings.importDestination')}
              </Text>
              <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
                {destinationLabel}
              </Text>
            </Pressable>

            {showSidePicker ? (
              <View style={{ gap: 6, marginTop: 10 }}>
                <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                  {t('openings.sidePickerTitle')}
                </Text>
                <RepertoireSidePicker
                  value={importSide}
                  onChange={onImportSideChange}
                  disabled={busy}
                />
              </View>
            ) : null}

            {plan.duplicateCount > 0 ? (
              <>
                <Text
                  style={[styles.section, { color: colors.foreground }]}
                  testID="opening-import-duplicates-section"
                >
                  {t('openings.importDuplicatePolicy')}
                </Text>
                {(
                  [
                    ['skip', 'openings.importDuplicatesSkip'],
                    ['import', 'openings.importDuplicatesImport'],
                    ['cancel', 'openings.importDuplicatesCancel'],
                  ] as const
                ).map(([policy, labelKey]) => (
                  <Pressable
                    key={policy}
                    disabled={busy}
                    onPress={() => onDuplicatePolicyChange(policy)}
                    style={styles.radioRow}
                    testID={`opening-import-dup-${policy}`}
                  >
                    <View
                      style={[
                        styles.radio,
                        {
                          borderColor: colors.border,
                          backgroundColor:
                            duplicatePolicy === policy ? colors.primary : 'transparent',
                        },
                      ]}
                    />
                    <Text style={{ color: colors.foreground, flex: 1 }}>{t(labelKey)}</Text>
                  </Pressable>
                ))}
                <Text style={{ color: colors.mutedForeground, fontSize: 12, marginTop: 4 }}>
                  {t('openings.importDuplicateHint', { count: plan.duplicateCount })}
                </Text>
              </>
            ) : null}

            {showSubfolderOption ? (
              <View style={styles.switchRow}>
                <Text style={{ color: colors.foreground, flex: 1 }}>
                  {t('openings.importSubfolderPerGame')}
                </Text>
                <Switch
                  value={subfolderPerGame}
                  onValueChange={onSubfolderPerGameChange}
                  disabled={busy}
                  testID="opening-import-subfolder-switch"
                />
              </View>
            ) : null}

            {onNameOverrideChange ? (
              <View style={{ marginTop: 12, gap: 8 }}>
                <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
                  {t('openings.importEditNames')}
                </Text>
                {(duplicatePolicy === 'skip'
                  ? plan.importableWhenSkippingDuplicates
                  : plan.lines.filter((l) => l.identity && l.identity.mainlineSans.length > 0)
                )
                  .slice(0, 40)
                  .map((line) => (
                    <TextInput
                      key={line.key}
                      value={nameOverrides?.get(line.key) ?? line.suggestedName}
                      onChangeText={(value) => onNameOverrideChange(line.key, value)}
                      editable={!busy}
                      testID={`opening-import-name-${line.key}`}
                      style={{
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.input,
                        color: colors.foreground,
                        borderRadius: 10,
                        paddingHorizontal: 10,
                        paddingVertical: 8,
                        fontSize: 13,
                      }}
                    />
                  ))}
              </View>
            ) : null}

            {plan.invalidCount > 0 ? (
              <View style={{ marginTop: 10, gap: 4 }}>
                <Text style={{ color: colors.destructive, fontFamily: 'Inter_500Medium' }}>
                  {t('openings.importInvalidDetail')}
                </Text>
                {plan.invalid.slice(0, 8).map((inv, i) => (
                  <Text key={i} style={{ color: colors.mutedForeground, fontSize: 12 }}>
                    {t('openings.importInvalidLine', {
                      game: inv.gameIndex + 1,
                      branch: inv.branchIndex + 1,
                      move: inv.offendingSan || '—',
                      message: inv.message,
                    })}
                  </Text>
                ))}
              </View>
            ) : null}

            {error ? (
              <Text
                style={{ color: colors.destructive, fontSize: 13, marginTop: 10, lineHeight: 18 }}
                testID="opening-import-confirm-error"
              >
                {error}
              </Text>
            ) : null}

          </ScrollView>

          <View style={styles.actions}>
            <Pressable onPress={onCancel} disabled={busy} testID="opening-import-confirm-cancel">
              <Text style={{ color: colors.mutedForeground }}>{t('common.cancel')}</Text>
            </Pressable>
            <Pressable
              onPress={onConfirm}
              disabled={busy || duplicatePolicy === 'cancel' || importable === 0 || (showSidePicker && !importSide)}
              style={[
                styles.confirmBtn,
                {
                  backgroundColor: colors.primary,
                  opacity:
                    busy || duplicatePolicy === 'cancel' || importable === 0 || (showSidePicker && !importSide)
                      ? 0.5
                      : 1,
                },
              ]}
              testID="opening-import-confirm-submit"
            >
              {busy ? (
                <ActivityIndicator color={colors.primaryForeground} />
              ) : (
                <Text style={{ color: colors.primaryForeground, fontFamily: 'Inter_600SemiBold' }}>
                  {t('openings.importConfirmAction', { count: importable })}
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
  card: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    gap: 10,
  },
  title: { fontSize: 18, fontFamily: 'Inter_600SemiBold' },
  summary: { fontSize: 13, lineHeight: 18 },
  destBtn: {
    marginTop: 10,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 2,
  },
  section: { marginTop: 12, fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  radioRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  radio: { width: 16, height: 16, borderRadius: 8, borderWidth: 1 },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 12,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 16,
    marginTop: 8,
  },
  confirmBtn: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
