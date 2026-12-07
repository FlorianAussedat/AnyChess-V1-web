/**
 * Lot 08 — Eclipse-themed repertoire correspondence report for a personal game.
 */
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { DesignTokens } from '@/constants/designTokens';
import type { GameRepertoireReport } from '@/lib/gameRepertoireAnalysis';
import { conformityRate } from '@/lib/gameRepertoireAnalysis';

const KIND_COLORS: Record<string, string> = {
  conforming: '#3D9A6A',
  'alternate-conforming': '#3D9A6A',
  'personal-exit': '#D4893A',
  'opponent-exit': '#3B6EA5',
  'end-of-preparation': '#8A93A3',
  'transposition-return': '#5B8DEF',
  undetermined: '#8A93A3',
  'out-of-book': '#6B7280',
};

export function GameRepertoireReportView({
  report,
  labels,
  onOpenPgn,
  onAnalyzePosition,
  onOpenTree,
  onRetrain,
  onOpenFolderSheet,
}: {
  report: GameRepertoireReport;
  labels: {
    summary: string;
    correspondence: string;
    timeline: string;
    divergence: string;
    actions: string;
    conforming: string;
    firstExit: string;
    exitPersonal: string;
    exitOpponent: string;
    exitEnd: string;
    exitNone: string;
    prepared: string;
    consultCourse: string;
    retrain: string;
    seePgn: string;
    analyze: string;
    openTree: string;
    folderSheet: string;
    presentInRep: string;
    alternate: string;
    youLeft: string;
    opponentLeft: string;
    endPrep: string;
    transpose: string;
    outOfBook: string;
    conformity: string;
    noDenom: string;
  };
  onOpenPgn?: (ply: number) => void;
  onAnalyzePosition?: (fen: string, ply: number) => void;
  onOpenTree?: () => void;
  onRetrain?: () => void;
  onOpenFolderSheet?: () => void;
}) {
  const colors = useColors();
  const rate = conformityRate(report);
  const exitLabel =
    report.exitCause === 'personal'
      ? labels.exitPersonal
      : report.exitCause === 'opponent'
        ? labels.exitOpponent
        : report.exitCause === 'end-of-preparation'
          ? labels.exitEnd
          : labels.exitNone;

  const kindLabel = (kind: string) => {
    switch (kind) {
      case 'conforming':
        return labels.presentInRep;
      case 'alternate-conforming':
        return labels.alternate;
      case 'personal-exit':
        return labels.youLeft;
      case 'opponent-exit':
        return labels.opponentLeft;
      case 'end-of-preparation':
        return labels.endPrep;
      case 'transposition-return':
        return labels.transpose;
      default:
        return labels.outOfBook;
    }
  };

  const timeline = report.annotations.filter(
    (a) =>
      a.isUserMove ||
      a.kind === 'opponent-exit' ||
      a.kind === 'end-of-preparation' ||
      a.kind === 'transposition-return',
  );

  return (
    <View style={styles.root} testID="game-repertoire-report">
      <Text style={[styles.section, { color: colors.mutedForeground }]}>
        {labels.summary}
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
          {report.openingLabel ?? '—'}
        </Text>
        <Text style={{ color: colors.mutedForeground, fontSize: 13, marginTop: 4 }}>
          {report.userSide === 'white' ? 'White' : 'Black'} · {exitLabel}
        </Text>
        {report.matchedLines[0] ? (
          <Text style={{ color: colors.mutedForeground, fontSize: 12, marginTop: 4 }}>
            {report.matchedLines.map((l) => l.displayName).join(' · ')}
          </Text>
        ) : null}
      </View>

      <Text style={[styles.section, { color: colors.mutedForeground }]}>
        {labels.correspondence}
      </Text>
      <View style={styles.row}>
        <View
          style={[styles.tile, { backgroundColor: colors.card, borderColor: colors.border }]}
          testID="game-rep-conforming-tile"
        >
          <Text style={{ color: KIND_COLORS.conforming, fontSize: 22, fontFamily: 'Inter_700Bold' }}>
            {report.conformingPersonalMoves}
          </Text>
          <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
            {labels.conforming}
          </Text>
        </View>
        <View
          style={[styles.tile, { backgroundColor: colors.card, borderColor: colors.border }]}
          testID="game-rep-exit-tile"
        >
          <Text style={{ color: KIND_COLORS['personal-exit'], fontSize: 22, fontFamily: 'Inter_700Bold' }}>
            {report.firstExitPly ?? '—'}
          </Text>
          <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
            {labels.firstExit}
          </Text>
        </View>
      </View>
      <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
        {rate.rate == null
          ? labels.noDenom
          : `${labels.conformity}: ${Math.round(rate.rate * 100)}% (${report.conformingPersonalMoves}/${report.conformingPersonalDenominator})`}
      </Text>

      <Text style={[styles.section, { color: colors.mutedForeground }]}>
        {labels.timeline}
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        {timeline.slice(-12).map((a) => {
          const moveNo = Math.ceil(a.ply / 2);
          const prefix =
            a.playedBy === 'white' ? `${moveNo}.` : `${moveNo}...`;
          return (
            <View key={`${a.ply}:${a.san}`} style={styles.timelineRow}>
              <View
                style={[
                  styles.dot,
                  { backgroundColor: KIND_COLORS[a.kind] ?? colors.mutedForeground },
                ]}
              />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
                  {prefix}
                  {a.san}
                </Text>
                <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                  {kindLabel(a.kind)}
                </Text>
              </View>
            </View>
          );
        })}
      </View>

      {report.exitCause !== 'none' && report.fenBeforeExit ? (
        <>
          <Text style={[styles.section, { color: colors.mutedForeground }]}>
            {labels.divergence}
          </Text>
          <View
            style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
            testID="game-rep-divergence"
          >
            <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
              {labels.prepared}
            </Text>
            {report.preparedMovesAtExit.length > 0 ? (
              <Text
                style={{
                  color: KIND_COLORS.conforming,
                  fontSize: 28,
                  fontFamily: 'Inter_700Bold',
                  marginVertical: 8,
                }}
              >
                {report.preparedMoveAtExit}
              </Text>
            ) : (
              <Text style={{ color: colors.mutedForeground, marginVertical: 8 }}>—</Text>
            )}
            <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
              {labels.consultCourse}
            </Text>
          </View>
        </>
      ) : null}

      <Text style={[styles.section, { color: colors.mutedForeground }]}>
        {labels.actions}
      </Text>
      <View style={styles.actions}>
        {onRetrain ? (
          <Pressable
            onPress={onRetrain}
            style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
            testID="game-rep-retrain"
          >
            <Text style={{ color: colors.primaryForeground, fontFamily: 'Inter_600SemiBold' }}>
              {labels.retrain}
            </Text>
          </Pressable>
        ) : null}
        {onOpenPgn ? (
          <Pressable
            onPress={() => onOpenPgn(report.firstExitPly ?? 0)}
            style={[styles.secondaryBtn, { borderColor: colors.border }]}
            testID="game-rep-open-pgn"
          >
            <Text style={{ color: colors.foreground }}>{labels.seePgn}</Text>
          </Pressable>
        ) : null}
        {onAnalyzePosition && report.fenBeforeExit ? (
          <Pressable
            onPress={() =>
              onAnalyzePosition(report.fenBeforeExit!, report.firstExitPly ?? 0)
            }
            style={[styles.secondaryBtn, { borderColor: colors.border }]}
            testID="game-rep-analyze"
          >
            <Text style={{ color: colors.foreground }}>{labels.analyze}</Text>
          </Pressable>
        ) : null}
        {onOpenTree ? (
          <Pressable
            onPress={onOpenTree}
            style={[styles.secondaryBtn, { borderColor: colors.border }]}
            testID="game-rep-tree"
          >
            <Text style={{ color: colors.foreground }}>{labels.openTree}</Text>
          </Pressable>
        ) : null}
        {onOpenFolderSheet ? (
          <Pressable
            onPress={onOpenFolderSheet}
            style={[styles.secondaryBtn, { borderColor: colors.border }]}
            testID="game-rep-folder"
          >
            <Text style={{ color: colors.foreground }}>{labels.folderSheet}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 10 },
  section: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    marginTop: 8,
  },
  card: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    padding: 12,
    gap: 4,
  },
  row: { flexDirection: 'row', gap: 8 },
  tile: {
    flex: 1,
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    padding: 12,
    gap: 4,
  },
  timelineRow: { flexDirection: 'row', gap: 10, marginBottom: 10, alignItems: 'flex-start' },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 5 },
  actions: { gap: 8 },
  primaryBtn: {
    minHeight: DesignTokens.minTouchTarget,
    borderRadius: DesignTokens.radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  secondaryBtn: {
    minHeight: DesignTokens.minTouchTarget,
    borderRadius: DesignTokens.radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
});
