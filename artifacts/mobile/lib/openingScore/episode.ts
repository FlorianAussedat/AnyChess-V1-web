import { buildOpeningLineIdentity, newOpeningStatsId, openingStatsLineKey } from '../openingStats/identity';
import { openingStatsStore } from '../openingStats/OpeningStatsStore';
import { derivePedagogicalStates } from '../openingPedagogy/derivePedagogicalState';
import { openingEnrichmentStore } from '../repertoire/OpeningEnrichmentStore';
import type { OpeningLineIdentity, OpeningTrainingSide } from '../openingStats/types';
import { activeScoreOwner, appendScoreEvent, findScoreEpisode } from './store';
import type { ScoreEvent, ScoreCompletion } from './score';

export function scoreLine(fileId?: string | null, pathId?: string | null, side?: OpeningTrainingSide | null) {
  if (!fileId || !pathId) return null;
  return buildOpeningLineIdentity({
    fileId, pathId, side, contentRevision: openingEnrichmentStore.getFileMeta(fileId)?.contentRevision,
  });
}

export async function scoreKnowledge(line: OpeningLineIdentity | null, at = Date.now()) {
  if (!line) return undefined;
  const ledger = await openingStatsStore.loadAll();
  return derivePedagogicalStates({
    ...ledger, lines: [line], asOfIso: new Date(at).toISOString(),
  }).get(openingStatsLineKey(line.fileId, line.pathId))?.state;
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
  private readonly knowledge: ReturnType<typeof scoreKnowledge>;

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
    this.knowledge = scoreKnowledge(line).catch(() => undefined);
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
      void Promise.all([this.knowledge, this.ready]).then(([state, episodeId]) =>
        appendScoreEvent({ ...knowledgeEvent, knowledge: state, episodeId }, this.owner)).catch(() => {});
    }
  }
}
