/**
 * Independent expected-move + PGN-comment block for openings assistance.
 *
 * Intentionally separate from end/error action menus so Codex can place it
 * under the board (Play) or under blind notation (Réciter) without changing
 * the assistance contract.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import type { OpeningAssistanceLevel } from '@/lib/openingsAssistance';

export type ExpectedMoveAssistBlockProps = {
  level: OpeningAssistanceLevel | null;
  /** Display SAN (already localized by caller). */
  moveLabel: string | null;
  /** Partial hint cue (piece letter / from square). */
  hintCue?: string | null;
  comment: string | null;
  /** Remaining SANs when full line is revealed (next expected first). */
  remainingSans?: readonly string[] | null;
  /** Index to highlight inside remainingSans (usually 0). */
  highlightIndex?: number;
  testID?: string;
};

export function ExpectedMoveAssistBlock({
  level,
  moveLabel,
  hintCue = null,
  comment,
  remainingSans = null,
  highlightIndex = 0,
  testID = 'expected-move-assist-block',
}: ExpectedMoveAssistBlockProps) {
  const colors = useColors();
  const { t } = useTranslation();

  if (!level) return null;

  const title =
    level === 'hint'
      ? t('openings.assistHintTitle')
      : level === 'reveal-move'
        ? t('openings.assistRevealMoveTitle')
        : t('openings.assistRevealLineTitle');

  return (
    <View
      testID={testID}
      style={[
        styles.wrap,
        {
          backgroundColor: colors.card,
          borderColor: colors.border,
        },
      ]}
    >
      <Text
        style={{
          color: colors.mutedForeground,
          fontFamily: DesignTokens.typography.weightSemiBold,
          fontSize: 12,
        }}
      >
        {title}
      </Text>
      {level === 'hint' && hintCue ? (
        <Text
          testID={`${testID}-cue`}
          style={{
            color: colors.foreground,
            fontFamily: DesignTokens.typography.weightSemiBold,
            fontSize: 18,
          }}
        >
          {hintCue}
        </Text>
      ) : null}
      {moveLabel && level !== 'hint' ? (
        <Text
          testID={`${testID}-move`}
          style={{
            color: colors.foreground,
            fontFamily: DesignTokens.typography.weightSemiBold,
            fontSize: 18,
          }}
        >
          {moveLabel}
        </Text>
      ) : null}
      {level === 'reveal-line' && remainingSans && remainingSans.length > 0 ? (
        <Text
          testID={`${testID}-line`}
          style={{
            color: colors.foreground,
            fontFamily: DesignTokens.typography.weightRegular,
            fontSize: 14,
            lineHeight: 20,
          }}
        >
          {remainingSans.map((san, i) => {
            const mark = i === highlightIndex;
            return (
              <Text
                key={`${san}-${i}`}
                style={
                  mark
                    ? {
                        color: colors.primary,
                        fontFamily: DesignTokens.typography.weightSemiBold,
                      }
                    : undefined
                }
              >
                {i > 0 ? ' ' : ''}
                {san}
              </Text>
            );
          })}
        </Text>
      ) : null}
      {comment ? (
        <View testID="opening-expected-pgn-comment">
          <Text
            testID={`${testID}-comment`}
            style={{
              color: colors.mutedForeground,
              fontFamily: DesignTokens.typography.weightRegular,
              fontSize: 13,
              marginTop: 4,
            }}
          >
            {comment}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 4,
  },
});
