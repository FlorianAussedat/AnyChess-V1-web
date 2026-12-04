/**
 * Monthly / yearly activity calendar — intensity by exercise volume.
 */
import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import {
  buildActivityMonth,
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
  onOpenDayHistory?: (dateKey: string) => void;
};

const WEEKDAYS_FR = ['L', 'M', 'M', 'J', 'V', 'S', 'D'] as const;

function intensityColor(intensity: ActivityIntensity, colors: ReturnType<typeof useColors>): string {
  switch (intensity) {
    case 'future':
      return colors.border;
    case 'none':
      return colors.muted;
    case 'low':
      return '#2F6B4F';
    case 'mid':
      return '#3D9A6A';
    case 'high':
      return '#4CBF7F';
    case 'max':
      return '#6EE7A8';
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
  onOpenDayHistory,
}: Props) {
  const colors = useColors();
  const { t, language } = useTranslation();
  const [view, setView] = useState<'month' | 'year'>('month');
  const [year, setYear] = useState(initialMonth.year);
  const [month, setMonth] = useState(initialMonth.month);
  const [selected, setSelected] = useState<ActivityDayCell | null>(null);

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
            {WEEKDAYS_FR.map((d, i) => (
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
                    color: day.intensity === 'none' || day.intensity === 'future'
                      ? colors.mutedForeground
                      : '#FFFFFF',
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
          <ScrollView horizontal showsHorizontalScrollIndicator={false} testID="stats-activity-year-scroll">
            <View style={styles.yearGrid}>
              {yearSummary.days.map((day) => (
                <Pressable
                  key={day.dateKey}
                  onPress={() => {
                    setSelected(day);
                    setMonth(day.month);
                  }}
                  style={[
                    styles.yearCell,
                    {
                      backgroundColor: intensityColor(day.intensity, colors),
                      opacity: day.future ? 0.3 : 1,
                    },
                  ]}
                  testID={`stats-activity-yday-${day.dateKey}`}
                />
              ))}
            </View>
          </ScrollView>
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
              {onOpenDayHistory ? (
                <Pressable
                  onPress={() => onOpenDayHistory(selected.dateKey)}
                  testID="stats-activity-open-history"
                >
                  <Text style={{ color: colors.primary, fontSize: 13 }}>
                    {t('openings.statsActivityOpenHistory')}
                  </Text>
                </Pressable>
              ) : null}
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
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    marginBottom: 3,
    paddingHorizontal: 1,
  },
  yearGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    width: 53 * 12,
    gap: 2,
  },
  yearCell: {
    width: 10,
    height: 10,
    borderRadius: 2,
  },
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
