import { buildOpeningLineIdentity, newOpeningStatsId, openingStatsLineKey } from '../openingStats/identity';
import { openingStatsStore } from '../openingStats/OpeningStatsStore';
import { derivePedagogicalStates } from '../openingPedagogy/derivePedagogicalState';
import { fixedOpeningRevisionClock } from '../openingRevision/clock';
import {
  adaptiveStateKey,
  reconstructSharedOpeningMastery,
  SHARED_OPENING_MODE,
} from '../openingRevision/reconstruct';
import { openingEnrichmentStore } from '../repertoire/OpeningEnrichmentStore';
import type { OpeningLineIdentity, OpeningTrainingSide } from '../openingStats/types';
import type { OpeningMoveAttemptEvent, OpeningTrainingSession } from '../openingStats/types';
import { activeScoreOwner, appendScoreEvent, findScoreEpisode } from './store';
import type { ScoreEvent, ScoreCompletion } from './score';

export function scoreLine(fileId?: string | null, pathId?: string | null, side?: OpeningTrainingSide | null) {
  if (!fileId || !pathId) return null;
  return buildOpeningLineIdentity({
    fileId, pathId, side, contentRevision: openingEnrichmentStore.getFileMeta(fileId)?.contentRevision,
  });
}

function sessionTouchesLine(session: OpeningTrainingSession, fileId: string, pathId: string) {
  for (let i = 0; i < session.lineIds.length; i += 1) {
    if (session.lineIds[i] === pathId && (session.fileIds[i] ?? session.fileIds[0]) === fileId) {
      return true;
    }
  }
  return false;
}

/** Narrow the pedagogical/SRS ledger to one line before projecting. */
export function ledgerForScoreLine(
  ledger: { sessions: readonly OpeningTrainingSession[]; events: readonly OpeningMoveAttemptEvent[] },
  line: OpeningLineIdentity,
) {
  const sessions = ledger.sessions.filter(session =>
    sessionTouchesLine(session, line.fileId, line.pathId));
  const sessionIds = new Set(sessions.map(session => session.id));
  const events = ledger.events.filter(event =>
    sessionIds.has(event.sessionId) ||
    (event.line.fileId === line.fileId && event.line.pathId === line.pathId));
  return { sessions, events };
}

export type ScorePresentation = {
  knowledge: ScoreEvent['knowledge'];
  srsDue: boolean | null;
  srsDueAt?: number;
};

export async function scorePresentation(line: OpeningLineIdentity | null, at = Date.now()): Promise<ScorePresentation | undefined> {
  if (!line) return undefined;
  const ledger = await openingStatsStore.loadAll();
  const scoped = ledgerForScoreLine(ledger, line);
  const asOfIso = new Date(at).toISOString();
  const knowledge = derivePedagogicalStates({
    ...scoped, lines: [line], asOfIso,
  }).get(openingStatsLineKey(line.fileId, line.pathId))?.state;
  const mastery = reconstructSharedOpeningMastery({
    sessions: scoped.sessions,
    events: scoped.events,
    clock: fixedOpeningRevisionClock(asOfIso),
    currentRevisionByLine: new Map([
      [openingStatsLineKey(line.fileId, line.pathId), line.contentRevision],
    ]),
  });
  const state = mastery.get(
    adaptiveStateKey(line.fileId, line.pathId, SHARED_OPENING_MODE, line.contentRevision),
  );
  let srsDue: boolean | null = null;
  let srsDueAt: number | undefined;
  if (state) {
    if (!state.nextDueAtIso) srsDue = true;
    else {
      const due = Date.parse(state.nextDueAtIso);
      srsDue = Number.isFinite(due) && due <= at;
      if (srsDue) srsDueAt = due;
    }
  } else if (scoped.sessions.length === 0 && scoped.events.length === 0) {
    // Untouched line: no mastery row yet — treat as due for learning bonuses.
    srsDue = true;
  }
  return { knowledge, srsDue, srsDueAt };
}

/** @deprecated Prefer scorePresentation — kept for call-site clarity in older notes. */
export async function scoreKnowledge(line: OpeningLineIdentity | null, at = Date.now()) {
  return (await scorePresentation(line, at))?.knowledge;
}

export class RevisionScoreEpisode {
  readonly ready: Promise<string>;
  id?: string;
  private departed = false;
  private attemptId = '';
  private sequence = 0;
  private closed = false;
  private lastAt = 0;
  private switched = false;
  private clock: number | null = null;
  private durationMs = 0;
  private readonly owner = activeScoreOwner();
  private readonly presentation: Promise<ScorePresentation | undefined>;

  private readonly mode: ScoreEvent['mode'];
  private line: OpeningLineIdentity | null;

  constructor(mode: ScoreEvent['mode'], line: OpeningLineIdentity | null, resumeId?: string) {
    this.mode = mode;
    this.line = line;
    const fallbackId = newOpeningStatsId('score');
    if (resumeId || !line) {
      this.id = resumeId ?? fallbackId;
      this.ready = Promise.resolve(this.id);
    } else {
      this.ready = findScoreEpisode(this.owner, line, mode)
        .catch(() => undefined).then(previous => {
          this.id = previous ?? fallbackId;
          return this.id;
        });
    }
    this.presentation = scorePresentation(line).catch(() => undefined);
    this.retry();
  }

  retry() {
    if (this.attemptId && !this.closed) this.event('interrupt');
    this.closed = false;
    this.attemptId = newOpeningStatsId('score_attempt');
    this.sequence = 0;
    this.durationMs = 0;
    this.resumeClock();
    this.event('start');
  }

  pauseClock() {
    if (this.clock !== null) this.durationMs += Math.max(0, performance.now() - this.clock);
    this.clock = null;
  }

  resumeClock() {
    if (!this.closed) this.clock ??= performance.now();
  }

  switchLine(line: OpeningLineIdentity | null) {
    this.line = line;
    this.switched = true;
    if (!line || this.closed) return;
    // Snapshot pedagogy/SRS for the newly active line; never invent a state.
    const at = Math.max(Date.now(), this.lastAt + 1);
    this.lastAt = at;
    const sequence = this.sequence++;
    const attemptId = this.attemptId;
    const mode = this.mode;
    void Promise.all([scorePresentation(line, at), this.ready]).then(([presentation, episodeId]) =>
      appendScoreEvent({
        episodeId, rulesVersion: 1, attemptId, sequence, at, mode, line,
        kind: 'knowledge',
        knowledge: presentation?.knowledge,
        srsDue: presentation?.srsDue ?? null,
        srsDueAt: presentation?.srsDueAt,
      }, this.owner)).catch(() => {});
  }

  finish(expected: readonly string[] | null | undefined, observed: readonly string[], credit: ScoreCompletion['credit'], pathId?: string) {
    const fullPath = !!expected?.length && expected.length === observed.length &&
      expected.every((san, i) => san === observed[i]);
    if (!fullPath || !this.line || (pathId !== undefined && this.line.pathId !== pathId)) {
      this.event('interrupt');
      return;
    }
    this.event('complete', {
      credit: this.switched && credit === 'full' ? 'partial-from-join' : credit,
      expectedPlies: expected.length,
      observedPlies: observed.length,
      contentRevision: this.line.contentRevision,
    });
  }

  observe(kind: 'progress' | 'wrong' | 'hint' | 'reveal', action: NonNullable<ScoreEvent['action']>) {
    this.event(kind, undefined, action);
  }

  leave() {
    if (this.departed) return;
    if (!this.closed) this.event('interrupt');
    this.event('leave');
    this.departed = true;
  }

  event(kind: ScoreEvent['kind'], completion?: ScoreCompletion, action?: ScoreEvent['action']) {
    if (this.closed && kind !== 'leave') return;
    const closing = kind === 'complete' || kind === 'interrupt';
    if (closing) {
      this.pauseClock();
      this.closed = true;
    }
    this.lastAt = Math.max(Date.now(), this.lastAt + 1);
    const event: ScoreEvent = {
      episodeId: '', rulesVersion: 1, attemptId: this.attemptId, sequence: this.sequence++,
      at: this.lastAt, mode: this.mode, line: this.line, kind, completion, action,
      durationMs: closing ? Math.round(this.durationMs) : undefined,
    };
    void this.ready.then(episodeId => appendScoreEvent({ ...event, episodeId }, this.owner)).catch(() => {});
    if (kind === 'start' && event.line) {
      const knowledgeEvent: ScoreEvent = { ...event, sequence: this.sequence++, kind: 'knowledge' };
      void Promise.all([this.presentation, this.ready]).then(([presentation, episodeId]) =>
        appendScoreEvent({
          ...knowledgeEvent,
          knowledge: presentation?.knowledge,
          srsDue: presentation?.srsDue ?? null,
        srsDueAt: presentation?.srsDueAt,
          episodeId,
        }, this.owner)).catch(() => {});
    }
  }
}
