import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import Svg, { Line as SvgLine, Polyline, Text as SvgText } from 'react-native-svg';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCloudAccount } from '@/hooks/useCloudAccount';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { repertoireService, cachedTrainingPathsForPgn } from '@/lib/repertoire';
import { openingStatsLineKey } from '@/lib/openingStats/identity';
import { scorePeriod, scoreQuality, type ScoreEvent, type ScoreSummary } from '@/lib/openingScore/score';
import { activeScoreOwner, flushScore, loadScore, loadScoreAttempts, subscribeScore } from '@/lib/openingScore/store';
import { isSqlitePreviewRuntime } from '@/lib/sqlitePreview/runtime';

type Line = { fileId: string; pathId: string };
const day = 86_400_000;
const asOf = (results?: ScoreSummary[]) => Math.max(Date.now(), results?.at(-1)?.endedAt ?? 0);
const signed = (n: number) => n > 0 ? `+${n}` : String(n).replace('-', '−');

function useScore(line?: Line | null) {
  const fileId = line?.fileId;
  const pathId = line?.pathId;
  const cloudOwner = useCloudAccount().user?.id ?? 'guest';
  const owner = isSqlitePreviewRuntime() ? activeScoreOwner() : cloudOwner;
  const [snapshot, setSnapshot] = useState<{ owner: string; data: Awaited<ReturnType<typeof loadScore>> }>();
  const [failed, setFailed] = useState(false);
  useFocusEffect(useCallback(() => {
    let active = true;
    let revision = 0;
    const read = () => {
      const request = ++revision;
      void loadScore(fileId && pathId ? { fileId, pathId } : undefined, owner).then(result => {
        if (!active || request !== revision) return;
        setSnapshot({ owner, data: result });
        setFailed(false);
      }).catch(() => {
        if (active && request === revision) setFailed(true);
      });
    };
    const unsubscribe = subscribeScore(read);
    read();
    return () => { active = false; unsubscribe(); };
  }, [fileId, pathId, owner]));
  return { data: snapshot?.owner === owner ? snapshot.data : undefined, failed };
}

function useCopy() {
  const { language } = useTranslation();
  return (fr: string, en: string) => language === 'fr' ? fr : en;
}

function ScoreText({ children, strong }: React.PropsWithChildren<{ strong?: boolean }>) {
  const colors = useColors();
  return <Text style={{ color: colors.foreground, fontSize: strong ? 20 : 13,
    fontFamily: strong ? 'Inter_600SemiBold' : 'Inter_400Regular' }}>{children}</Text>;
}

function Card({ children }: React.PropsWithChildren) {
  const colors = useColors();
  return <View style={{ backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1,
    padding: 14, gap: 8, borderRadius: 14 }}>{children}</View>;
}

function ScoreValue({ value }: { value: number }) {
  const colors = useColors();
  const { language } = useTranslation();
  return <Text style={{ color: colors.primary, fontSize: 32, fontFamily: 'Inter_600SemiBold' }}>
    {new Intl.NumberFormat(language).format(value).replace('-', '−')}{value === 0 ? ' point' : ' pts'}
  </Text>;
}

function Chart({ points, compact = false }: { points: ReturnType<typeof scorePeriod>['points']; compact?: boolean }) {
  const colors = useColors();
  if (points.length <= 2) return null;
  const low = points.reduce((min, p) => Math.min(min, p.balance), Infinity);
  const high = points.reduce((max, p) => Math.max(max, p.balance), -Infinity);
  const start = points[0]!.at;
  const end = points[points.length - 1]!.at;
  const left = compact ? 2 : 32;
  const y = (balance: number) => high === low ? 40 : 74 - 64 * (balance - low) / (high - low);
  const coords = points.map(p => `${left + (298 - left) * (p.at - start) / Math.max(1, end - start)},${y(p.balance)}`);
  const levels = [...new Set([low, ...(low < 0 && high > 0 ? [0] : []), high])];
  return <Svg width="100%" height={compact ? 44 : 104} viewBox="0 0 300 84" preserveAspectRatio="none">
    {!compact && levels.map(level => <React.Fragment key={level}>
      <SvgLine x1={left} x2={298} y1={y(level)} y2={y(level)} strokeWidth={1} stroke={colors.border} />
      <SvgText x={0} y={y(level) + 3} fill={colors.mutedForeground} fontSize={8}>{level}</SvgText>
    </React.Fragment>)}
    <Polyline points={coords.join(' ')} fill="none" stroke={colors.primary} strokeWidth={2} />
  </Svg>;
}

function StorageMessage() {
  const copy = useCopy();
  return <Pressable accessibilityRole="button" onPress={() => void flushScore().catch(() => {})}>
    <ScoreText>{copy('Enregistrement non confirmé · Réessayer', 'Saving unconfirmed · Retry')}</ScoreText>
  </Pressable>;
}

export function RevisionScoreHub() {
  const router = useRouter();
  const { data, failed } = useScore();
  const copy = useCopy();
  const now = asOf(data?.results);
  const period = data && scorePeriod(data.results, now - 7 * day, now);
  return <Card>
    <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/openings/stats', params: { tab: 'score' } })}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <ScoreText>{copy('Score de révision', 'Revision score')}</ScoreText>
          {period && <ScoreValue value={period.balance} />}
          {period && <ScoreText>{data.results.length ? copy(`${signed(period.change)} pts sur 7 jours`, `${signed(period.change)} pts over 7 days`)
            : copy('Le score évoluera après tes révisions.', 'Your score will change after your reviews.')}</ScoreText>}
        </View>
        {period && period.entries.length > 0 && <View style={{ width: '32%' }}><Chart points={period.points} compact /></View>}
        <ScoreText>›</ScoreText>
      </View>
    </Pressable>
    {(failed || data?.unconfirmed) && <StorageMessage />}
  </Card>;
}

function entrySummary(result: ScoreSummary, fr: boolean) {
  if (!result.completed) return fr ? 'Interruption' : 'Interrupted';
  if (result.revealed) return fr ? 'Avec révélation' : 'Revealed';
  if (result.hints) return fr ? 'Avec aide' : 'Assisted';
  if (result.wrong) return fr ? 'Après correction' : 'Corrected';
  return fr ? 'Parfait' : 'Perfect';
}

function bonusExplanation(result: ScoreSummary, copy: (fr: string, en: string) => string) {
  switch (result.bonusReason) {
    case 'awarded':
      return result.knowledge === 'acquired'
        ? copy('Bonus · ligne acquise et due au SRS', 'Bonus · acquired line due for SRS')
        : copy('Bonus · présentation pédagogique éligible', 'Bonus · eligible pedagogical presentation');
    case 'not-due':
      return copy('Pas de bonus · ligne acquise révisée avant l’échéance SRS',
        'No bonus · acquired line revised before its SRS due date');
    case 'recent-bonus':
      return copy('Pas de bonus · une réussite éligible récente compte déjà pour cette ligne',
        'No bonus · an eligible success already counted recently for this line');
    case 'knowledge-unavailable':
      return copy('Bonus suspendu · état de départ indisponible',
        'Bonus suspended · starting knowledge unavailable');
    case 'ineligible-completion':
      return copy('Pas de bonus · crédit partiel ou retenu',
        'No bonus · partial or withheld credit');
    default:
      return null;
  }
}

function Calculation({ result }: { result: ScoreSummary }) {
  const copy = useCopy();
  const explanation = bonusExplanation(result, copy);
  return <>
    <ScoreText>{copy('Bonus', 'Bonus')} {signed(result.bonus)} · {result.wrong} {copy('erreur(s)', 'error(s)')} ({signed(-3 * result.wrong)}) · {result.hints} {copy('indice(s)', 'hint(s)')} ({signed(-2 * result.hints)})</ScoreText>
    {explanation && <ScoreText>{explanation}</ScoreText>}
    {result.revealed && <ScoreText>{copy('Révélation · −10', 'Reveal · −10')}</ScoreText>}
    {!result.revealed && result.bonus - 3 * result.wrong - 2 * result.hints < -10 &&
      <ScoreText>{copy('Perte limitée à −10', 'Loss capped at −10')}</ScoreText>}
  </>;
}

export function RevisionScoreBilan({ episodeId, line }: { episodeId?: string; line?: Line | null }) {
  const router = useRouter();
  const copy = useCopy();
  const { language } = useTranslation();
  const { data, failed } = useScore(line);
  if (!episodeId || !line) return null;
  const result = data?.results.find(r => r.episodeId === episodeId);
  const index = data?.results.findIndex(r => r.id === result?.id) ?? -1;
  const before = data?.results.slice(0, Math.max(0, index)).reduce((sum, r) => sum + r.delta, 0) ?? 0;
  return <Card>
    {result && <>
      <ScoreText strong>{signed(result.delta)} pts · {entrySummary(result, language === 'fr')}</ScoreText>
      <Calculation result={result} />
      <ScoreText>{copy('Score provisoire de la ligne', 'Provisional line score')} · {before} → {before + result.delta}</ScoreText>
    </>}
    {(failed || data?.unconfirmed) && <StorageMessage />}
    <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/openings/score-line', params: { fileId: line.fileId, pathId: line.pathId } })}>
      <ScoreText>{copy('Historique du score', 'Score history')} ›</ScoreText>
    </Pressable>
  </Card>;
}

function AttemptBreakdown({ result }: { result: ScoreSummary }) {
  const { language } = useTranslation();
  const copy = useCopy();
  const cloudOwner = useCloudAccount().user?.id ?? 'guest';
  const owner = isSqlitePreviewRuntime() ? activeScoreOwner() : cloudOwner;
  const [details, setDetails] = useState<ScoreEvent[]>([]);
  const { fileId, pathId } = result.line;
  useEffect(() => {
    let mounted = true;
    void loadScoreAttempts({ fileId, pathId }, result.episodeId, owner).then(events => {
      if (mounted) setDetails(events);
    }).catch(() => {});
    return () => { mounted = false; };
  }, [fileId, pathId, result.episodeId, owner]);
  const attempts = [...new Set(details.map(e => e.attemptId))];
  if (attempts.length === 0) return null;
  return <>{attempts.map((id, i) => {
    const events = details.filter(e => e.attemptId === id);
    const end = events.at(-1);
    return <ScoreText key={id}>{i ? copy('Réessai', 'Retry') : copy('Présentation', 'Presentation')} · {new Date(events[0]!.at).toLocaleString(language)} · {events[0]!.mode === 'play' ? copy('Jouer', 'Play') : copy('Réciter', 'Recite')} · {events.filter(e => e.kind === 'wrong').length} {copy('erreur(s)', 'error(s)')} · {events.filter(e => e.kind === 'hint').length} {copy('indice(s)', 'hint(s)')}{events.some(e => e.kind === 'reveal') ? copy(' · Révélation', ' · Reveal') : ''}{end?.kind === 'complete' ? '' : copy(' · Interruption', ' · Interrupted')}</ScoreText>;
  })}</>;
}

function History({ results }: { results: ScoreSummary[] }) {
  const { language } = useTranslation();
  const copy = useCopy();
  const [limit, setLimit] = useState(20);
  const [open, setOpen] = useState<string>();
  let running = results.reduce((sum, r) => sum + r.delta, 0);
  return <>
    {results.slice(-limit).reverse().map(result => {
      const after = running;
      running -= result.delta;
      return <Card key={result.id}>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: open === result.id }}
          onPress={() => setOpen(open === result.id ? undefined : result.id)}>
          <ScoreText>{new Date(result.endedAt).toLocaleDateString(language)} · {result.mode === 'play' ? copy('Jouer', 'Play') : copy('Réciter', 'Recite')}</ScoreText>
          <ScoreText>{entrySummary(result, language === 'fr')} · {signed(result.delta)} pts · {running} → {after}</ScoreText>
        </Pressable>
        {open === result.id && <>
          <Calculation result={result} />
          <AttemptBreakdown result={result} />
        </>}
      </Card>;
    })}
    {results.length > limit && <Pressable accessibilityRole="button" onPress={() => setLimit(limit + 20)}>
      <ScoreText>{copy('Afficher plus', 'Show more')}</ScoreText>
    </Pressable>}
  </>;
}

export function RevisionScoreLine({ line }: { line: Line }) {
  const copy = useCopy();
  const { data, failed } = useScore(line);
  const now = asOf(data?.results);
  const period = data && scorePeriod(data.results, data.started, now);
  return <>
    {(failed || data?.unconfirmed) && <StorageMessage />}
    {period && <Card>
      <ScoreText strong>{copy('Score de la ligne', 'Line score')} · {period.balance} pts</ScoreText>
      <Chart points={period.points} />
      {!period.entries.length && <ScoreText>{copy('Aucun exercice comptabilisé.', 'No scored exercises yet.')}</ScoreText>}
    </Card>}
    {data && <History results={data.results} />}
  </>;
}

function ScoreGroups({ results, start }: { results: ScoreSummary[]; start: number }) {
  const copy = useCopy();
  const router = useRouter();
  const [expanded, setExpanded] = useState<string>();
  const [openedFile, setOpenedFile] = useState<string>();
  const [sort, setSort] = useState<'total' | 'recent' | 'lost'>('total');
  const lines = new Map<string, { line: Line; total: number; recent: number; lost: number; side: string; group: string; label: string; fileName: string }>();
  for (const r of results) {
    const key = openingStatsLineKey(r.line.fileId, r.line.pathId);
    let row = lines.get(key);
    if (!row) {
      const file = repertoireService.getFile(r.line.fileId);
      const folder = file && repertoireService.getFolder(file.folderId);
      const path = file && cachedTrainingPathsForPgn(file.pgnText).find(p => p.id === r.line.pathId);
      row = { line: r.line, total: 0, recent: 0, lost: 0,
        side: path ? (folder?.side ?? r.line.side ?? 'archive') : 'archive',
        group: path ? (folder?.id ?? 'archive') : 'archive',
        fileName: file?.displayName ?? file?.filename ?? copy('Archive', 'Archive'),
        label: path?.sans.join(' ') ?? r.line.pathId.split('|').at(-1) ?? r.line.pathId };
      lines.set(key, row);
    }
    row.total += r.delta;
    if ((r.accountedAt ?? r.endedAt) >= start) {
      row.recent += r.delta;
      row.lost += Math.max(0, -r.delta);
    }
  }
  const ordered = [...lines.values()].sort((a, b) => b[sort] - a[sort]);
  return <Card>
    <ScoreText strong>{copy('Score par camp et ouverture', 'Score by side and opening')}</ScoreText>
    <View style={{ flexDirection: 'row', gap: 14 }}>
      {(['total', 'recent', 'lost'] as const).map((key, i) => <Pressable key={key} accessibilityRole="button"
        accessibilityState={{ selected: sort === key }} onPress={() => setSort(key)}>
        <ScoreText>{[copy('Cumul', 'Total'), copy('Évolution', 'Change'), copy('Pertes', 'Losses')][i]}</ScoreText>
      </Pressable>)}
    </View>
    {(['white', 'black', 'archive'] as const).map((side, index) => {
      const rows = ordered.filter(r => r.side === side);
      if (!rows.length) return null;
      const folders = new Map<string, typeof rows>();
      for (const row of rows) {
        const list = folders.get(row.group) ?? [];
        list.push(row);
        folders.set(row.group, list);
      }
      return <View key={side} style={{ gap: 8 }}>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: expanded === side }}
          onPress={() => setExpanded(expanded === side ? undefined : side)}>
          <ScoreText>{[copy('Blancs', 'White'), copy('Noirs', 'Black'), copy('Archives', 'Archive')][index]} · {rows.reduce((sum, r) => sum + r.total, 0)} pts</ScoreText>
        </Pressable>
        {expanded === side && [...folders].sort((a, b) =>
          b[1].reduce((sum, r) => sum + r[sort], 0) - a[1].reduce((sum, r) => sum + r[sort], 0))
          .map(([id, group]) => <View key={id} style={{ paddingLeft: 12, gap: 6 }}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: openedFile === id }}
              onPress={() => setOpenedFile(openedFile === id ? undefined : id)}>
              <ScoreText>{repertoireService.getFolder(id)?.name ?? copy('Archives', 'Archive')} · {group.reduce((sum, r) => sum + r.total, 0)} pts</ScoreText>
            </Pressable>
            {openedFile === id && group.map(r => <Pressable key={openingStatsLineKey(r.line.fileId, r.line.pathId)}
              accessibilityRole="button" onPress={() => router.push({ pathname: '/openings/score-line', params: { fileId: r.line.fileId, pathId: r.line.pathId } })}>
              <Text style={{ paddingLeft: 12 }} numberOfLines={2}><ScoreText>{r.fileName} · {r.label} · {r.total} pts{sort === 'recent' ? ` · ${signed(r.recent)}` : sort === 'lost' ? ` · −${r.lost}` : ''}</ScoreText></Text>
            </Pressable>)}
          </View>)}
      </View>;
    })}
  </Card>;
}

export function RevisionScoreProgress() {
  const { language } = useTranslation();
  const colors = useColors();
  const copy = useCopy();
  const { data, failed } = useScore();
  const [days, setDays] = useState(7);
  const [help, setHelp] = useState(false);
  const [qualityOpen, setQualityOpen] = useState(false);
  if (!data) return failed ? <StorageMessage /> : <ActivityIndicator color={colors.primary} />;
  const now = asOf(data?.results);
  const start = days ? now - days * day : data.started;
  const period = scorePeriod(data.results, start, now);
  const previous = days && start - days * day >= data.started ?
    scorePeriod(data.results, start - days * day, start - 1) : null;
  const current = scoreQuality(period.entries);
  const prior = previous ? scoreQuality(previous.entries) : null;
  const duration = (ms: number | null) => ms == null ? copy('Indisponible', 'Unavailable') :
    ms < 60_000 ? `${Math.floor(ms / 1000)} s` : ms < 3_600_000 ? `${Math.floor(ms / 60_000)} min` :
      `${Math.floor(ms / 3_600_000)} h ${Math.floor(ms / 60_000) % 60} min`;
  const date = (at: number) => new Date(at).toLocaleDateString(language);
  return <View style={{ gap: 10 }}>
    <View style={{ flexDirection: 'row', gap: 6 }}>
      {[7, 30, 90, 0].map(n => <Pressable key={n} accessibilityRole="button"
        accessibilityState={{ selected: days === n }} onPress={() => setDays(n)}
        style={{ flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 8,
          backgroundColor: days === n ? colors.primary : colors.card }}>
        <Text style={{ color: days === n ? colors.primaryForeground : colors.foreground }}>
          {n ? `${n} ${copy('j', 'd')}` : copy('Tout', 'All')}
        </Text>
      </Pressable>)}
    </View>
    <Card>
      <ScoreText>{copy('Score global', 'Overall score')}</ScoreText>
      <ScoreValue value={period.balance} />
      <ScoreText>{signed(period.change)} pts · {date(Math.max(start, data.started))} → {date(now)}</ScoreText>
      <Chart points={period.points} />
      {!!data.results.length && <ScoreText>{copy('Record personnel', 'Personal best')} · {period.record} pts</ScoreText>}
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: help }} onPress={() => setHelp(!help)}>
        <ScoreText>{copy('Comprendre le score', 'How scoring works')}</ScoreText>
      </Pressable>
      {help && <ScoreText>{copy(
        'Ligne terminée à crédit plein · +10 si non acquise et présentation éligible, ou +1 si acquise et due au SRS. Coup raté · −3. Indice · −2. Révélation · −10. Les réessais sous cinq minutes partagent un seul bonus. Pour une ligne non acquise, un nouveau bonus +10 n’est possible qu’après 18 heures depuis le précédent bonus éligible de cette ligne. Les pénalités restent. Tu peux réviser librement hors échéance : pénalités sans bonus. Le calendrier SRS n’est pas modifié. Total global sans plancher.',
        'Fully credited completed line · +10 if not acquired and eligible, or +1 if acquired and SRS-due. Wrong move · −3. Hint · −2. Reveal · −10. Retries within five minutes share one bonus. For a non-acquired line, another +10 bonus is only possible 18 hours after that line’s previous eligible bonus. Penalties remain. Free early revision: penalties without bonus. SRS schedule is unchanged. Global total has no floor.')}</ScoreText>}
      <ScoreText>{copy('Depuis le', 'Scoring since')} {date(data.started)}</ScoreText>
    </Card>
    {(failed || data.unconfirmed) && <StorageMessage />}
    <Card>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {[
          [copy('Temps mesuré', 'Measured time'), duration(current.activeMs),
            current.activeMs !== null && prior?.activeMs != null
              ? `${signed(Math.round((current.activeMs - prior.activeMs) / 60_000))} min` : null],
          [copy('Sans aide', 'Unaided'), current.perfect + current.corrected,
            prior ? signed(current.perfect + current.corrected - prior.perfect - prior.corrected) : null],
          [copy('Indices', 'Hints'), current.hints, prior ? signed(current.hints - prior.hints) : null],
          [copy('Révélations', 'Reveals'), current.reveals, prior ? signed(current.reveals - prior.reveals) : null],
        ].map(([label, value, change]) => <View key={label} style={{ width: '47%', padding: 8, borderRadius: 8, backgroundColor: colors.background }}>
          <ScoreText>{label}</ScoreText>
          <ScoreText strong>{value}</ScoreText>
          {change && <ScoreText>{change}</ScoreText>}
        </View>)}
      </View>
      {prior ? <ScoreText>{copy('Période précédente', 'Previous period')} · {prior.ended} {copy('exercices terminés', 'completed exercises')} · {duration(prior.activeMs)} · {prior.hints} {copy('indices', 'hints')}</ScoreText>
        : days > 0 && <ScoreText>{copy('Période précédente incomplète ou indisponible.', 'Previous period incomplete or unavailable.')}</ScoreText>}
    </Card>
    <Card>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: qualityOpen }} onPress={() => setQualityOpen(!qualityOpen)}>
        <ScoreText strong>{copy('Qualité des exercices', 'Exercise quality')} ›</ScoreText>
        <ScoreText>{current.ended} {copy('exercices terminés', 'completed exercises')} · {current.interruptions} {copy('interruptions', 'interruptions')}</ScoreText>
      </Pressable>
      {qualityOpen && <>
      {current.ended > 0 && <View style={{ flexDirection: 'row', height: 7, borderRadius: 4, overflow: 'hidden' }}>
        {[current.perfect, current.corrected, current.assisted, current.revealed].map((count, i) =>
          count > 0 && <View key={i} style={{ flex: count, backgroundColor: [colors.primary, colors.foreground, colors.mutedForeground, colors.destructive][i] }} />)}
      </View>}
      <ScoreText>{copy('Parfaits', 'Perfect')} {current.perfect} · {copy('Après correction', 'Corrected')} {current.corrected}</ScoreText>
      <ScoreText>{copy('Avec aide', 'Assisted')} {current.assisted} · {copy('Avec révélation', 'Revealed')} {current.revealed}</ScoreText>
      {(['play', 'recite'] as const).map(mode => {
        const m = scoreQuality(period.entries, mode);
        return <ScoreText key={mode}>{mode === 'play' ? copy('Jouer', 'Play') : copy('Réciter', 'Recite')} · {m.perfect + m.corrected}/{m.ended} {copy('sans aide', 'unaided')}</ScoreText>;
      })}
      </>}
    </Card>
    <ScoreGroups results={data.results} start={start} />
    <History results={period.entries} />
  </View>;
}
