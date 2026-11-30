/**
 * Tag picker / catalog editor for openings. Single-file mode saves the checked
 * set; bulk mode adds or removes the checked tags on the whole selection.
 */
import React, { useEffect, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import type { OpeningTag } from '@/lib/repertoire';
import { confirmAction } from '@/lib/openings/confirmAction';

type Props = {
  visible: boolean;
  tags: readonly OpeningTag[];
  /** Initially checked tag ids (single-file mode). */
  initialSelectedIds?: readonly string[];
  /** Number of selected openings when editing in bulk. */
  bulkCount?: number;
  busy?: boolean;
  error?: string | null;
  onClose: () => void;
  onSave?: (tagIds: string[]) => void;
  onBulkAdd?: (tagIds: string[]) => void;
  onBulkRemove?: (tagIds: string[]) => void;
  onCreateTag: (name: string) => Promise<OpeningTag | void>;
  onRenameTag: (tagId: string, name: string) => Promise<unknown>;
  onDeleteTag: (tagId: string) => Promise<void>;
};

export function OpeningTagsModal({
  visible,
  tags,
  initialSelectedIds,
  bulkCount,
  busy = false,
  error,
  onClose,
  onSave,
  onBulkAdd,
  onBulkRemove,
  onCreateTag,
  onRenameTag,
  onDeleteTag,
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const bulk = bulkCount != null;
  const catalogOnly = !bulk && !onSave;

  useEffect(() => {
    if (!visible) return;
    setChecked(new Set(initialSelectedIds ?? []));
    setDraft('');
    setEditingId(null);
    setLocalError(null);
    // Reset only when the modal opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const toggle = (tagId: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(tagId)) next.delete(tagId);
      else next.add(tagId);
      return next;
    });
  };

  const submitDraft = async () => {
    if (!draft.trim()) return;
    setLocalError(null);
    try {
      if (editingId) {
        await onRenameTag(editingId, draft);
      } else {
        const created = await onCreateTag(draft);
        if (created) setChecked((prev) => new Set(prev).add(created.id));
      }
      setDraft('');
      setEditingId(null);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  };

  const askDelete = (tag: OpeningTag) => {
    confirmAction(
      t('openings.tagDelete'),
      t('openings.tagDeleteBody', { name: tag.name }),
      () => {
        setChecked((prev) => {
          const next = new Set(prev);
          next.delete(tag.id);
          return next;
        });
        if (editingId === tag.id) {
          setEditingId(null);
          setDraft('');
        }
        void onDeleteTag(tag.id).catch((err) =>
          setLocalError(err instanceof Error ? err.message : String(err)),
        );
      },
      { destructive: true, confirmLabel: t('openings.delete') },
    );
  };

  const ids = [...checked];
  const message = localError ?? error ?? null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View
          style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
          testID="opening-tags-modal"
        >
          <View style={styles.header}>
            <Text style={[styles.title, { color: colors.foreground }]}>{t('openings.tags')}</Text>
            <Pressable onPress={onClose} hitSlop={10} testID="opening-tags-close">
              <Ionicons name="close" size={22} color={colors.mutedForeground} />
            </Pressable>
          </View>

          <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
            {tags.length === 0 ? (
              <Text style={[styles.empty, { color: colors.mutedForeground }]}>
                {t('openings.tagsEmpty')}
              </Text>
            ) : null}
            {tags.map((tag) => {
              const on = checked.has(tag.id);
              return (
                <View key={tag.id} style={styles.tagRow}>
                  <Pressable
                    onPress={() => toggle(tag.id)}
                    disabled={catalogOnly}
                    accessibilityRole={catalogOnly ? undefined : 'checkbox'}
                    accessibilityState={catalogOnly ? undefined : { checked: on }}
                    style={styles.tagMain}
                    testID={`opening-tag-toggle-${tag.id}`}
                  >
                    {catalogOnly ? null : (
                      <Ionicons
                        name={on ? 'checkbox' : 'square-outline'}
                        size={22}
                        color={on ? colors.primary : colors.mutedForeground}
                      />
                    )}
                    {tag.color ? (
                      <View style={[styles.dot, { backgroundColor: tag.color }]} />
                    ) : null}
                    <Text
                      numberOfLines={1}
                      style={[styles.tagName, { color: colors.foreground }]}
                    >
                      {tag.name}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      setEditingId(tag.id);
                      setDraft(tag.name);
                      setLocalError(null);
                    }}
                    hitSlop={8}
                    style={styles.iconHit}
                    accessibilityLabel={t('openings.tagRename')}
                    testID={`opening-tag-rename-${tag.id}`}
                  >
                    <Ionicons name="pencil-outline" size={18} color={colors.mutedForeground} />
                  </Pressable>
                  <Pressable
                    onPress={() => askDelete(tag)}
                    hitSlop={8}
                    style={styles.iconHit}
                    accessibilityLabel={t('openings.tagDelete')}
                    testID={`opening-tag-delete-${tag.id}`}
                  >
                    <Ionicons name="trash-outline" size={18} color={colors.destructive} />
                  </Pressable>
                </View>
              );
            })}
          </ScrollView>

          <View style={styles.createRow}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder={t('openings.tagNamePlaceholder')}
              placeholderTextColor={colors.mutedForeground}
              onSubmitEditing={() => void submitDraft()}
              style={[
                styles.input,
                { backgroundColor: colors.input, color: colors.foreground, borderColor: colors.border },
              ]}
              testID="opening-tag-input"
            />
            <Pressable
              onPress={() => void submitDraft()}
              disabled={!draft.trim()}
              accessibilityLabel={editingId ? t('openings.tagRename') : t('openings.tagCreate')}
              style={[
                styles.createBtn,
                { backgroundColor: colors.primary, opacity: draft.trim() ? 1 : 0.5 },
              ]}
              testID="opening-tag-submit"
            >
              <Ionicons
                name={editingId ? 'checkmark' : 'add'}
                size={22}
                color={colors.primaryForeground}
              />
            </Pressable>
          </View>
          {message ? (
            <Text style={[styles.error, { color: colors.destructive }]}>{message}</Text>
          ) : null}

          {bulk ? (
            <View style={styles.footer}>
              <Pressable
                onPress={() => onBulkAdd?.(ids)}
                disabled={busy || ids.length === 0}
                style={[
                  styles.footBtn,
                  {
                    backgroundColor: colors.primary,
                    borderColor: colors.primary,
                    opacity: busy || ids.length === 0 ? 0.5 : 1,
                  },
                ]}
                testID="opening-tags-bulk-add"
              >
                <Text style={[styles.footLabel, { color: colors.primaryForeground }]}>
                  {t('openings.tagsAddToSelection')}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => onBulkRemove?.(ids)}
                disabled={busy || ids.length === 0}
                style={[
                  styles.footBtn,
                  {
                    borderColor: colors.border,
                    opacity: busy || ids.length === 0 ? 0.5 : 1,
                  },
                ]}
                testID="opening-tags-bulk-remove"
              >
                <Text style={[styles.footLabel, { color: colors.foreground }]}>
                  {t('openings.tagsRemoveFromSelection')}
                </Text>
              </Pressable>
            </View>
          ) : catalogOnly ? null : (
            <View style={styles.footer}>
              <Pressable
                onPress={() => onSave?.(ids)}
                disabled={busy}
                style={[
                  styles.footBtn,
                  { backgroundColor: colors.primary, borderColor: colors.primary, opacity: busy ? 0.5 : 1 },
                ]}
                testID="opening-tags-save"
              >
                <Text style={[styles.footLabel, { color: colors.primaryForeground }]}>
                  {t('common.save')}
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '85%',
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 10,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 16, fontFamily: 'Inter_600SemiBold' },
  list: { flexGrow: 0, maxHeight: 280 },
  empty: { fontSize: 13, fontFamily: 'Inter_400Regular', paddingVertical: 8 },
  tagRow: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44 },
  tagMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  tagName: { flex: 1, fontSize: 14, fontFamily: 'Inter_500Medium' },
  iconHit: { width: 36, height: 44, alignItems: 'center', justifyContent: 'center' },
  createRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
  },
  createBtn: {
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  error: { fontSize: 12, fontFamily: 'Inter_400Regular' },
  footer: { gap: 8 },
  footBtn: {
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  footLabel: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
});
