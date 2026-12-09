/**
 * Inline end-of-line PGN comment — never a blocking modal.
 * Lot 13C bis: stays in the scroll flow under the board / move list.
 */
import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';

const COLLAPSED_CHARS = 110;

type Props = {
  comment: string;
  testID?: string;
};

export function FinalLineCommentCard({
  comment,
  testID = 'final-line-comment-card',
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const body = comment.trim();
  const long = body.length > COLLAPSED_CHARS;
  const [expanded, setExpanded] = useState(!long);

  const preview = useMemo(() => {
    if (!long || expanded) return body;
    const cut = body.slice(0, COLLAPSED_CHARS);
    const soft = cut.replace(/\s+\S*$/, '');
    return `${soft || cut}…`;
  }, [body, expanded, long]);

  if (!body) return null;

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.surfaceElevated ?? colors.card,
          borderColor: colors.border,
        },
      ]}
      testID={testID}
    >
      <Pressable
        onPress={() => long && setExpanded((v) => !v)}
        accessibilityRole={long ? 'button' : undefined}
        style={styles.header}
        testID={`${testID}-toggle`}
      >
        <Text style={[styles.title, { color: colors.foreground }]}>
          {t('openings.finalCommentTitle')}
        </Text>
        {long ? (
          <Text style={{ color: colors.mutedForeground, fontSize: 16 }}>
            {expanded ? '▴' : '▾'}
          </Text>
        ) : null}
      </Pressable>
      <Text
        style={[styles.body, { color: colors.mutedForeground }]}
        testID={`${testID}-body`}
      >
        {preview}
      </Text>
      {long ? (
        <Pressable
          onPress={() => setExpanded((v) => !v)}
          hitSlop={8}
          testID={`${testID}-more`}
        >
          <Text style={[styles.more, { color: colors.primary }]}>
            {expanded
              ? t('openings.finalCommentCollapse')
              : t('openings.finalCommentExpand')}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    padding: 12,
    gap: 8,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  title: {
    fontSize: 14,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
  },
  more: {
    fontSize: 13,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
});
