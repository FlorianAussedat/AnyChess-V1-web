/**
 * Monthly / yearly activity calendar — intensity by exercise volume.
 */
import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { VisualExerciseHistoryStrip } from './VisualExerciseHistoryStrip';
import { DesignTokens } from '@/constants/designTokens';
import {
  buildActivityMonth,
  buildVisualExerciseHistory,
  type VisualExerciseCell,
  buildActivityYear,
  type ActivityDayCell,
  type ActivityIntensity,
  type ActivityMonthSummary,
  type ActivityYearSummary,
} from '@/lib/openingPedagogy';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '@/lib/openingStats';

type Props = {
  sessions: readonly OpeningTrainingSession[];
  events: readonly OpeningMoveAttemptEvent[];
  initialMonth: ActivityMonthSummary;
  initialYear: ActivityYearSummary;
  modes?: readonly OpeningExerciseModeId[];
  lineKeySet?: ReadonlySet<string>;
  nowMs?: number;
  onOpenAttempt?: (cell: VisualExerciseCell) => void;
};

const WEEKDAYS = { fr: ['L', 'M', 'M', 'J', 'V', 'S', 'D'], en: ['M', 'T', 'W', 'T', 'F', 'S', 'S'] } as const;

function intensityColor(intensity: ActivityIntensity, colors: ReturnType<typeof useColors>): string {
  switch (intensity) {
    case 'future':
      return colors.border;
    case 'none':
      return colors.muted;
    case 'low':
      return colors.masteryAcquired ? `${colors.masteryAcquired}66` : '#2F6B4F';
    case 'mid':
      return colors.masteryAcquired ?? '#53BA90';
    case 'high':
      return colors.masteryAcquired ?? '#53BA90';
    case 'max':
      return colors.masteryAcquired ? '#7ED4B0' : '#6EE7A8';
    default:
      return colors.muted;
  }
}

function mondayBasedWeekday(year: number, month: number, day: number): number {
  // JS: 0=Sun…6=Sat → Monday-based 0…6
  const js = new Date(year, month - 1, day).getDay();
  return (js + 6) % 7;
}

export function ActivityCalendarSection({
  sessions,
  events,
  initialMonth,
  initialYear,
  modes,
  lineKeySet,
  nowMs,
  onOpenAttempt,
}: Props) {
  const colors = useColors();
  const { t, language } = useTranslation();
  const [view, setView] = useState<'month' | 'year'>('month');
  const [year, setYear] = useState(initialMonth.year);
  const [month, setMonth] = useState(initialMonth.month);
  const [selection, setSelected] = useState<ActivityDayCell | null>(null);

  const locale = language === 'en' ? 'en-GB' : 'fr-FR';
  const monthTitle = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(
        new Date(year, month - 1, 1),
      ),
    [locale, month, year],
  );

  const formatDayLabel = (dateKey: string): string => {
    const [y, m, d] = dateKey.split('-').map(Number);
    if (!y || !m || !d) return dateKey;
    const local = new Date(nowMs ?? Date.now());
    for (const delta of [0, 1]) {
      const day = new Date(local.getFullYear(), local.getMonth(), local.getDate() - delta);
      if (day.getFullYear() === y && day.getMonth() + 1 === m && day.getDate() === d) {
        return t(delta === 0 ? 'openings.statsActivityToday' : 'openings.statsActivityYesterday');
      }
    }
    return new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }).format(new Date(y, m - 1, d));
  };

  const formatDurationShort = (ms: number): string => {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    if (h > 0) return `${h}h ${mins}m`;
    if (mins > 0) return `${mins} min`;
    return `${s}s`;
  };

  const monthSummary = useMemo(() => {
    if (
      year === initialMonth.year &&
      month === initialMonth.month &&
      view === 'month'
    ) {
      return initialMonth;
    }
    return buildActivityMonth({
      sessions,
      events,
      year,
      month,
      nowMs,
      modes,
      lineKeySet,
    });
  }, [
    events,
    initialMonth,
    lineKeySet,
    modes,
    month,
    nowMs,
    sessions,
    view,
    year,
  ]);

  const yearSummary = useMemo(() => {
    if (year === initialYear.year && view === 'year') return initialYear;
    return buildActivityYear({
      sessions,
      events,
      year,
      nowMs,
      modes,
      lineKeySet,
    });
  }, [events, initialYear, lineKeySet, modes, nowMs, sessions, view, year]);

  const selected = (view === 'month' ? monthSummary.days : yearSummary.days)
    .find((day) => day.dateKey === selection?.dateKey);
  const leadingBlank = mondayBasedWeekday(monthSummary.year, monthSummary.month, 1);

  const shiftMonth = (delta: number) => {
    let m = month + delta;
    let y = year;
    if (m < 1) {
      m = 12;
      y -= 1;
    } else if (m > 12) {
      m = 1;
      y += 1;
    }
    setMonth(m);
    setYear(y);
    setSelected(null);
  };

  const goToday = () => {
    const n = new Date(nowMs ?? Date.now());
    setYear(n.getFullYear());
    setMonth(n.getMonth() + 1);
    setView('month');
    setSelected(null);
  };

  return (
    <View style={styles.wrap} testID="stats-activity-calendar">
      <Text style={[styles.title, { color: colors.mutedForeground }]}>
        {t('openings.statsActivityCalendarTitle')}
      </Text>
      <Text style={[styles.hint, { color: colors.mutedForeground }]}>
        {t('openings.statsActivityCalendarHint')}
      </Text>

      <View style={styles.toolbar}>
        <Pressable
          onPress={() => setView('month')}
          style={[
            styles.chip,
            {
              borderColor: colors.border,
              backgroundColor: view === 'month' ? colors.primary : colors.card,
            },
          ]}
          testID="stats-activity-view-month"
        >
          <Text
            style={{
              color: view === 'month' ? colors.primaryForeground : colors.foreground,
              fontSize: 12,
            }}
          >
            {t('openings.statsActivityMonth')}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setView('year')}
          style={[
            styles.chip,
            {
              borderColor: colors.border,
              backgroundColor: view === 'year' ? colors.primary : colors.card,
            },
          ]}
          testID="stats-activity-view-year"
        >
          <Text
            style={{
              color: view === 'year' ? colors.primaryForeground : colors.foreground,
              fontSize: 12,
            }}
          >
            {t('openings.statsActivityYear')}
          </Text>
        </Pressable>
        <Pressable onPress={goToday} testID="stats-activity-today" style={styles.todayBtn}>
          <Text style={{ color: colors.primary, fontSize: 12 }}>
            {t('openings.statsActivityToday')}
          </Text>
        </Pressable>
      </View>

      {view === 'month' ? (
        <>
          <View style={styles.navRow}>
            <Pressable onPress={() => shiftMonth(-1)} testID="stats-activity-prev-month" hitSlop={8}>
              <Ionicons name="chevron-back" size={20} color={colors.foreground} />
            </Pressable>
            <Text style={[styles.monthLabel, { color: colors.foreground }]} testID="stats-activity-month-title">
              {monthTitle}
            </Text>
            <Pressable onPress={() => shiftMonth(1)} testID="stats-activity-next-month" hitSlop={8}>
              <Ionicons name="chevron-forward" size={20} color={colors.foreground} />
            </Pressable>
          </View>

          <Text style={[styles.monthSummary, { color: colors.foreground }]} testID="stats-activity-month-summary">
            {t('openings.statsActivityMonthSummary', {
              active: monthSummary.activeDays,
              elapsed: monthSummary.elapsedDays,
              exercises: monthSummary.totalActivity,
              lines: monthSummary.distinctLines,
            })}
          </Text>

          <View style={styles.weekdayRow}>
            {WEEKDAYS[language].map((d, i) => (
              <Text key={`${d}-${i}`} style={[styles.weekday, { color: colors.mutedForeground }]}>
                {d}
              </Text>
            ))}
          </View>
          <View style={styles.monthGrid}>
            {Array.from({ length: leadingBlank }).map((_, i) => (
              <View key={`pad-${i}`} style={styles.dayCell} />
            ))}
            {monthSummary.days.map((day) => (
              <Pressable
                key={day.dateKey}
                accessibilityRole="button"
                accessibilityLabel={`${formatDayLabel(day.dateKey)} · ${day.activityCount}`}
                onPress={() => setSelected(day)}
                style={[
                  styles.dayCell,
                  {
                    backgroundColor: intensityColor(day.intensity, colors),
                    borderWidth: selected?.dateKey === day.dateKey ? 2 : 0,
                    borderColor: colors.primary,
                    opacity: day.future ? 0.35 : 1,
                  },
                ]}
                testID={`stats-activity-day-${day.dateKey}`}
              >
                <Text
                  style={{
                    color:
                      day.intensity === 'none' || day.intensity === 'future'
                        ? colors.mutedForeground
                        : colors.primaryForeground,
                    fontSize: 11,
                    fontFamily: DesignTokens.typography.weightSemiBold,
                  }}
                >
                  {day.day}
                </Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : (
        <>
          <View style={styles.navRow}>
            <Pressable
              onPress={() => {
                setYear((y) => y - 1);
                setSelected(null);
              }}
              testID="stats-activity-prev-year"
              hitSlop={8}
            >
              <Ionicons name="chevron-back" size={20} color={colors.foreground} />
            </Pressable>
            <Text style={[styles.monthLabel, { color: colors.foreground }]}>{yearSummary.year}</Text>
            <Pressable
              onPress={() => {
                setYear((y) => y + 1);
                setSelected(null);
              }}
              testID="stats-activity-next-year"
              hitSlop={8}
            >
              <Ionicons name="chevron-forward" size={20} color={colors.foreground} />
            </Pressable>
          </View>
          <Text style={[styles.monthSummary, { color: colors.foreground }]}>
            {t('openings.statsActivityYearSummary', {
              active: yearSummary.activeDays,
              exercises: yearSummary.totalActivity,
            })}
          </Text>
          <View style={styles.yearGrid} testID="stats-activity-year-grid">
            {Array.from({ length: 12 }, (_, index) => {
              const days = yearSummary.days.filter((day) => day.month === index + 1);
              const blanks = mondayBasedWeekday(yearSummary.year, index + 1, 1);
              return (
                <View key={index} style={styles.yearMonth}>
                  <Text style={[styles.weekday, { flex: 0, color: colors.mutedForeground }]}>
                    {new Date(yearSummary.year, index, 1).toLocaleDateString(locale, { month: 'short' })}
                  </Text>
                  <View style={styles.monthGrid}>
                    {Array.from({ length: blanks }, (_, i) => <View key={i} style={styles.yearCell} />)}
                    {days.map((day) => (
                      <Pressable key={day.dateKey} accessibilityRole="button"
                        accessibilityLabel={`${formatDayLabel(day.dateKey)} · ${day.activityCount}`}
                        accessibilityState={{ selected: selected?.dateKey === day.dateKey }}
                        onPress={() => { setSelected(day); setMonth(day.month); }}
                        style={styles.yearCell} testID={`stats-activity-yday-${day.dateKey}`}>
                        <View style={[styles.yearSwatch, {
                          backgroundColor: intensityColor(day.intensity, colors),
                          borderColor: selected?.dateKey === day.dateKey ? colors.primary : 'transparent',
                          opacity: day.future ? 0.35 : 1,
                        }]} />
                      </Pressable>
                    ))}
                  </View>
                </View>
              );
            })}
          </View>
        </>
      )}

      <View style={styles.legend}>
        {(
          [
            ['none', 'openings.statsActivityLegendNone'],
            ['low', 'openings.statsActivityLegendLow'],
            ['mid', 'openings.statsActivityLegendMid'],
            ['high', 'openings.statsActivityLegendHigh'],
            ['max', 'openings.statsActivityLegendMax'],
          ] as const
        ).map(([id, key]) => (
          <View key={id} style={styles.legendItem}>
            <View
              style={[
                styles.legendSwatch,
                { backgroundColor: intensityColor(id, colors) },
              ]}
            />
            <Text style={{ color: colors.mutedForeground, fontSize: 10 }}>{t(key)}</Text>
          </View>
        ))}
      </View>

      {selected ? (
        <View
          style={[styles.dayDetail, { backgroundColor: colors.card }]}
          testID="stats-activity-day-detail"
        >
          <Text style={{ color: colors.foreground, fontFamily: DesignTokens.typography.weightSemiBold }}>
            {formatDayLabel(selected.dateKey)}
          </Text>
          {selected.future ? (
            <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
              {t('openings.statsActivityFutureDay')}
            </Text>
          ) : selected.activityCount === 0 ? (
            <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
              {t('openings.statsActivityEmptyDay')}
            </Text>
          ) : (
            <>
              <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                {t('openings.statsActivityDayMeta', {
                  activity: selected.activityCount,
                  attempts: selected.attempts,
                  completed: selected.completedEvaluable,
                  interrupted: selected.interrupted,
                  perfect: selected.perfect,
                  lines: selected.distinctLines,
                })}
              </Text>
              {selected.activeDurationMs > 0 ? (
                <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                  {t('openings.statsActivityDayDuration', {
                    duration: formatDurationShort(selected.activeDurationMs),
                  })}
                </Text>
              ) : null}
              {onOpenAttempt && (
                <VisualExerciseHistoryStrip
                  history={buildVisualExerciseHistory({
                    sessions: sessions.filter((session) => {
                      const date = new Date(session.endedAtIso || session.startedAtIso);
                      return date.getFullYear() === selected.year && date.getMonth() + 1 === selected.month &&
                        date.getDate() === selected.day;
                    }),
                    events, lineKeySet, modes, lineMeta: new Map(), limit: selected.attempts,
                  })}
                  onOpenAttempt={onOpenAttempt}
                />
              )}
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  title: {
    fontSize: 11,
    fontFamily: DesignTokens.typography.weightSemiBold,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  hint: { fontSize: 12 },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  chip: {
    borderWidth: 0,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  todayBtn: { paddingHorizontal: 4 },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  monthLabel: {
    fontSize: 16,
    fontFamily: DesignTokens.typography.weightSemiBold,
    textTransform: 'capitalize',
  },
  monthSummary: { fontSize: 13 },
  weekdayRow: { flexDirection: 'row', marginBottom: 2 },
  weekday: { flex: 1, textAlign: 'center', fontSize: 11 },
  monthGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  dayCell: {
    width: '14.28%',
    minHeight: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    marginBottom: 3,
    paddingHorizontal: 1,
  },
  yearGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 9 },
  yearMonth: { width: '31%', gap: 4 },
  yearCell: { width: '14.28%', aspectRatio: 1, padding: 1 },
  yearSwatch: { flex: 1, borderRadius: 3, borderWidth: 1 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendSwatch: { width: 12, height: 12, borderRadius: 3 },
  dayDetail: {
    borderWidth: 0,
    borderRadius: 12,
    padding: 12,
    gap: 6,
  },
});
