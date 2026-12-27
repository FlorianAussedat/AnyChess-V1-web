import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { DesignTokens } from '@/constants/designTokens';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';

type Props = {
  nodeId: string;
  comment: string;
  onCommit: (nodeId: string, comment: string) => void;
};

/** Edits the comment of the current move. The reader saves it into the library. */
export function ReaderCommentEditor({ nodeId, comment, onCommit }: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);

  useEffect(() => setDraft(null), [nodeId]);

  const button = (label: string, testID: string, onPress: () => void, primary = false) => (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        { borderColor: primary ? colors.primary : colors.border, backgroundColor: primary ? colors.secondary : colors.card, opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <Text style={[styles.label, { color: colors.foreground }]}>{label}</Text>
    </Pressable>
  );

  if (draft === null) {
    return (
      <View style={styles.row}>
        {button(comment.trim() ? t('parties.editComment') : t('parties.addComment'), 'reader-comment-edit', () => setDraft(comment))}
      </View>
    );
  }

  const commit = (value: string) => {
    setDraft(null);
    onCommit(nodeId, value);
  };

  return (
    <View style={styles.box} testID="reader-comment-editor">
      <TextInput
        testID="reader-comment-input"
        value={draft}
        onChangeText={setDraft}
        multiline
        autoFocus
        placeholder={t('parties.commentPlaceholder')}
        placeholderTextColor={colors.mutedForeground}
        style={[styles.input, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
      />
      <View style={styles.row}>
        {button(t('common.cancel'), 'reader-comment-cancel', () => setDraft(null))}
        {comment.trim() ? button(t('parties.deleteComment'), 'reader-comment-delete', () => commit('')) : null}
        {button(t('common.save'), 'reader-comment-save', () => commit(draft), true)}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: '100%', maxWidth: 560, gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' },
  input: { borderWidth: 1, borderRadius: DesignTokens.radius.sm, padding: 10, minHeight: 64, textAlignVertical: 'top' },
  chip: { borderWidth: 1, borderRadius: DesignTokens.radius.sm, paddingHorizontal: 10, paddingVertical: 6 },
  label: { fontSize: 12, fontFamily: DesignTokens.typography.weightSemiBold },
});
