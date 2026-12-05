import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from '@/hooks/useTranslation';
import { useColors } from '@/hooks/useColors';
import { usePreferences } from '@/hooks/usePreferences';
import { DesignTokens } from '@/constants/designTokens';
import { groupOpeningSans } from '@/lib/openingQuiz/groupOpeningSans';
import { formatSanForDisplay } from '@/lib/chess/notation';

type Props = {
  /** English/internal SAN list from chess.js / ECO — formatted for display. */
  sans: readonly string[];
  playerSide?: 'white' | 'black';
  testID?: string;
};

/**
 * Numbered White/Black SAN rows (shared with Quelle ouverture style).
 * Formats for display notation only — does not mutate internal SAN.
 */
export function NumberedSanRows({ sans, playerSide, testID }: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const { chessNotation } = usePreferences();
  const displaySans = useMemo(
    () => sans.map((san) => formatSanForDisplay(san, chessNotation)),
    [sans, chessNotation],
  );
  const rows = groupOpeningSans(displaySans);

  if (rows.length === 0) return null;

  const moveColor = (side: 'white' | 'black') =>
    playerSide && side !== playerSide ? colors.mutedForeground : colors.foreground;

  return (
    <View style={styles.wrap} testID={testID}>
      {playerSide ? (
        <View style={styles.row}>
          <View style={styles.num} />
          {(['white', 'black'] as const).map((side) => (
            <Text key={side} style={[styles.heading, { color: moveColor(side) }]}>
              {t(side === playerSide ? 'openings.moveHistoryPlayer' : 'openings.moveHistoryOpponent')}
            </Text>
          ))}
        </View>
      ) : null}
      {rows.map((row) => (
        <View key={row.moveNumber} style={styles.row}>
          <Text style={[styles.num, { color: colors.mutedForeground }]}>{row.moveNumber}.</Text>
          <Text style={[styles.san, { color: moveColor('white') }]}>{row.white ?? ''}</Text>
          <Text style={[styles.san, { color: moveColor('black') }]}>
            {row.black ?? ''}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: DesignTokens.spacing.xs },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: DesignTokens.spacing.md,
  },
  num: {
    width: 28,
    fontSize: 15,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  heading: { flex: 1, fontSize: 12, fontFamily: DesignTokens.typography.weightSemiBold },
  san: {
    flex: 1,
    fontSize: 16,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
});
