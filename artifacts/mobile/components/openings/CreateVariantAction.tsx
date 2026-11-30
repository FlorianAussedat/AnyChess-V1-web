/**
 * "Create variant from here": copies the first `plyCount` half-moves of a saved
 * study into a new independent line, then opens it in the editor.
 */
import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { repertoireService } from '@/lib/repertoire';
import { NameModal } from '@/components/openings/NameModal';

type Props = {
  fileId: string | null | undefined;
  /** Half-moves to keep; null when the current position is not on the main line. */
  plyCount: number | null;
  baseName: string;
  /** Runs first (e.g. save pending edits); return false to abort. */
  beforeCreate?: () => Promise<boolean>;
  disabled?: boolean;
  testID?: string;
};

export function CreateVariantAction({
  fileId,
  plyCount,
  baseName,
  beforeCreate,
  disabled = false,
  testID = 'opening-create-variant',
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const available = Boolean(fileId) && plyCount != null && plyCount > 0;
  const inactive = disabled || !available;

  const begin = useCallback(async () => {
    if (inactive) return;
    if (beforeCreate && !(await beforeCreate())) return;
    setError(null);
    setNameDraft(t('openings.createVariantNameDefault', { name: baseName }));
    setOpen(true);
  }, [baseName, beforeCreate, inactive, t]);

  const submit = useCallback(async () => {
    if (!fileId || plyCount == null) return;
    setBusy(true);
    setError(null);
    try {
      const created = await repertoireService.createVariantFromPly(fileId, plyCount, {
        displayName: nameDraft.trim() || undefined,
      });
      setOpen(false);
      router.push(
        `/openings/annotate?fileId=${encodeURIComponent(created.id)}&intentionalDuplicate=1` as Href,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [fileId, nameDraft, plyCount, router]);

  return (
    <>
      <Pressable
        onPress={() => void begin()}
        disabled={inactive}
        accessibilityRole="button"
        accessibilityHint={plyCount == null ? t('openings.createVariantNeedsMainLine') : undefined}
        style={[
          styles.chip,
          {
            borderColor: colors.border,
            backgroundColor: colors.card,
            opacity: inactive ? 0.5 : 1,
          },
        ]}
        testID={testID}
      >
        <Text style={[styles.label, { color: colors.foreground }]}>
          {t('openings.createVariant')}
        </Text>
      </Pressable>
      <NameModal
        visible={open}
        title={t('openings.createVariantTitle')}
        placeholder={t('openings.newPgnNamePlaceholder')}
        value={nameDraft}
        onChangeText={setNameDraft}
        onCancel={() => setOpen(false)}
        onSubmit={() => void submit()}
        busy={busy}
        error={error}
        submitLabel={t('openings.createVariant')}
      />
    </>
  );
}

const styles = StyleSheet.create({
  chip: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  label: { fontSize: 12, fontFamily: 'Inter_600SemiBold' },
});
