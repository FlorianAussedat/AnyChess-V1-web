/**
 * Lot 08 — Eclipse-themed repertoire correspondence report for a personal game.
 */
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { DesignTokens } from '@/constants/designTokens';
import type {
  GameRepertoireMatchedLine,
  GameRepertoireReport,
} from '@/lib/gameRepertoireAnalysis';
import { conformityRate, pickPrimaryDivergenceLine } from '@/lib/gameRepertoireAnalysis';

const KIND_COLORS: Record<string, string> = {
  conforming: '#3D9A6A',
  'alternate-conforming': '#3D9A6A',
  'personal-exit': '#D4893A',
  'opponent-exit': '#3B6EA5',
  'end-of-preparation': '#8A93A3',
  'transposition-return': '#5B8DEF',
  undetermined: '#8A93A3',
  'out-of-book': '#6B7280',
  uncovered: '#8A93A3',
};

export function GameRepertoireReportView({
  report,
  labels,
  sideLabel,
  selectedLineKey,
  onSelectLine,
  onOpenPgn,
  onAnalyzePosition,
  onOpenTree,
  onRetrain,
  onOpenFolderSheet,
  onOpenCourse,
}: {
  report: GameRepertoireReport;
  sideLabel: string;
  selectedLineKey?: string | null;
  onSelectLine?: (line: GameRepertoireMatchedLine) => void;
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
    played: string;
    notBad: string;
    consultCourse: string;
    retrain: string;
    retrainFromStart: string;
    seePgn: string;
    analyze: string;
    openTree: string;
    folderSheet: string;
    openCourse: string;
    presentInRep: string;
    alternate: string;
    youLeft: string;
    opponentLeft: string;
    endPrep: string;
    transpose: string;
    outOfBook: string;
    uncovered: string;
    emptyRep: string;
    invalidFen: string;
    conformity: string;
    noDenom: string;
    pickVariant: string;
  };
  onOpenPgn?: (ply: number) => void;
  onAnalyzePosition?: (fen: string, ply: number) => void;
  onOpenTree?: () => void;
  onRetrain?: (line: GameRepertoireMatchedLine) => void;
  onOpenFolderSheet?: (line: GameRepertoireMatchedLine) => void;
  onOpenCourse?: (line: GameRepertoireMatchedLine) => void;
}) {
  const colors = useColors();
  const rate = conformityRate(report);
  const [lineKey, setLineKey] = useState<string | null>(
    selectedLineKey ?? pickPrimaryDivergenceLine(report)?.lineKey ?? null,
  );
  const primary = pickPrimaryDivergenceLine(report, lineKey);

  const exitLabel =
    report.coverage === 'uncovered' || report.coverage === 'empty-repertoire'
      ? labels.uncovered
      : report.coverage === 'invalid-fen'
        ? labels.invalidFen
        : report.exitCause === 'personal'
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
      case 'uncovered':
        return labels.uncovered;
      default:
        return labels.outOfBook;
    }
  };

  const timeline = report.annotations;
  const uncovered =
    report.coverage === 'uncovered' ||
    report.coverage === 'empty-repertoire' ||
    report.coverage === 'invalid-fen';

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
          {sideLabel} · {exitLabel}
        </Text>
      </View>

      {uncovered ? (
        <View
          style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
          testID="game-rep-uncovered"
        >
          <Text style={{ color: colors.mutedForeground }}>
            {report.coverage === 'empty-repertoire'
              ? labels.emptyRep
              : report.coverage === 'invalid-fen'
                ? labels.invalidFen
                : labels.uncovered}
          </Text>
        </View>
      ) : (
        <>
          <Text style={[styles.section, { color: colors.mutedForeground }]}>
            {labels.correspondence}
          </Text>
          <View style={styles.row}>
            <View
              style={[styles.tile, { backgroundColor: colors.card, borderColor: colors.border }]}
              testID="game-rep-conforming-tile"
            >
              <Text
                style={{
                  color: KIND_COLORS.conforming,
                  fontSize: 22,
                  fontFamily: 'Inter_700Bold',
                }}
              >
                {report.conformingPersonalMoves}
                {report.conformingPersonalDenominator > 0
                  ? ` / ${report.conformingPersonalDenominator}`
                  : ''}
              </Text>
              <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                {labels.conforming}
              </Text>
            </View>
            <View
              style={[styles.tile, { backgroundColor: colors.card, borderColor: colors.border }]}
              testID="game-rep-exit-tile"
            >
              <Text
                style={{
                  color: KIND_COLORS['personal-exit'],
                  fontSize: 22,
                  fontFamily: 'Inter_700Bold',
                }}
              >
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
        </>
      )}

      <Text style={[styles.section, { color: colors.mutedForeground }]}>
        {labels.timeline}
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        {timeline.length === 0 ? (
          <Text style={{ color: colors.mutedForeground }}>—</Text>
        ) : (
          timeline.map((a) => {
            const prefix =
              a.playedBy === 'white' ? `${a.moveNumber}.` : `${a.moveNumber}...`;
            const highlight =
              a.ply === report.firstExitPly ||
              a.kind === 'transposition-return' ||
              a.kind === 'end-of-preparation';
            return (
              <Pressable
                key={`${a.ply}:${a.san}`}
                onPress={() => onOpenPgn?.(a.ply)}
                style={[styles.timelineRow, highlight ? styles.timelineHighlight : null]}
                testID={`game-rep-ply-${a.ply}`}
              >
                <View
                  style={[
                    styles.dot,
                    { backgroundColor: KIND_COLORS[a.kind] ?? colors.mutedForeground },
                  ]}
                />
                <View style={{ flex: 1 }}>
                  <Text
                    style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}
                  >
                    {prefix}
                    {a.san}
                  </Text>
                  <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                    {kindLabel(a.kind)}
                  </Text>
                </View>
              </Pressable>
            );
          })
        )}
      </View>

      {!uncovered && report.exitCause !== 'none' && report.fenBeforeExit ? (
        <>
          <Text style={[styles.section, { color: colors.mutedForeground }]}>
            {labels.divergence}
          </Text>
          <View
            style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
            testID="game-rep-divergence"
          >
            {report.firstExitSan ? (
              <>
                <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                  {labels.played}
                </Text>
                <Text
                  style={{
                    color: KIND_COLORS['personal-exit'],
                    fontSize: 24,
                    fontFamily: 'Inter_700Bold',
                    marginBottom: 8,
                  }}
                >
                  {report.firstExitSan}
                </Text>
              </>
            ) : null}
            <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
              {labels.prepared}
            </Text>
            {report.preparedMovesAtExit.length > 0 ? (
              <Text
                style={{
                  color: KIND_COLORS.conforming,
                  fontSize: 22,
                  fontFamily: 'Inter_700Bold',
                  marginVertical: 8,
                }}
                testID="game-rep-prepared-moves"
              >
                {report.preparedMovesAtExit.join(' · ')}
              </Text>
            ) : (
              <Text style={{ color: colors.mutedForeground, marginVertical: 8 }}>—</Text>
            )}
            {report.exitCause === 'personal' ? (
              <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                {labels.notBad}
              </Text>
            ) : (
              <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                {labels.consultCourse}
              </Text>
            )}

            {(report.divergenceLines.length > 1 || report.matchedLines.length > 1) && (
              <View style={{ marginTop: 12, gap: 6 }} testID="game-rep-line-picker">
                <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                  {labels.pickVariant}
                </Text>
                {(report.divergenceLines.length > 0
                  ? report.divergenceLines
                  : report.matchedLines
                ).map((line) => {
                  const selected = line.lineKey === (lineKey ?? primary?.lineKey);
                  return (
                    <Pressable
                      key={line.lineKey}
                      onPress={() => {
                        setLineKey(line.lineKey);
                        onSelectLine?.(line);
                      }}
                      style={[
                        styles.lineChip,
                        {
                          borderColor: selected ? colors.primary : colors.border,
                          backgroundColor: selected ? colors.primary + '22' : 'transparent',
                        },
                      ]}
                      testID={`game-rep-line-${line.fileId}`}
                    >
                      <Text style={{ color: colors.foreground }}>
                        {line.lineName || line.displayName}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>
        </>
      ) : null}

      <Text style={[styles.section, { color: colors.mutedForeground }]}>
        {labels.actions}
      </Text>
      <View style={styles.actions}>
        {onRetrain && primary ? (
          <Pressable
            onPress={() => onRetrain(primary)}
            style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
            testID="game-rep-retrain"
          >
            <Text style={{ color: colors.primaryForeground, fontFamily: 'Inter_600SemiBold' }}>
              {labels.retrain}
            </Text>
            <Text style={{ color: colors.primaryForeground, fontSize: 11, marginTop: 2 }}>
              {labels.retrainFromStart}
            </Text>
          </Pressable>
        ) : null}
        {onOpenPgn ? (
          <Pressable
            onPress={() => onOpenPgn(report.firstExitPly ?? report.annotations.at(-1)?.ply ?? 0)}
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
        {onOpenCourse && primary ? (
          <Pressable
            onPress={() => onOpenCourse(primary)}
            style={[styles.secondaryBtn, { borderColor: colors.border }]}
            testID="game-rep-course"
          >
            <Text style={{ color: colors.foreground }}>{labels.openCourse}</Text>
          </Pressable>
        ) : null}
        {onOpenFolderSheet && primary ? (
          <Pressable
            onPress={() => onOpenFolderSheet(primary)}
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
  timelineRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10,
    alignItems: 'flex-start',
    minHeight: DesignTokens.minTouchTarget - 8,
  },
  timelineHighlight: {
    opacity: 1,
  },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 5 },
  actions: { gap: 8 },
  primaryBtn: {
    minHeight: DesignTokens.minTouchTarget,
    borderRadius: DesignTokens.radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  secondaryBtn: {
    minHeight: DesignTokens.minTouchTarget,
    borderRadius: DesignTokens.radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  lineChip: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
});
