import type { ScoreEvent } from './score.ts';

const kinds = ['start', 'knowledge', 'progress', 'wrong', 'hint', 'reveal', 'complete', 'interrupt', 'leave'];
const knowledge = ['acquired', 'consolidate', 'learning', 'unworked'];
const credits = ['full', 'partial-from-join', 'withheld'];
const details = ['basic', 'precise', 'move', 'line'];

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function onlyKeys(value: Record<string, unknown>, allowed: string[]) {
  return Object.keys(value).every(key => allowed.includes(key));
}
function bounded(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}
function natural(value: unknown, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
}
function oneOf(value: unknown, values: string[]) {
  return typeof value === 'string' && values.includes(value);
}

export function isScoreEvent(value: unknown): value is ScoreEvent {
  if (!record(value) || !onlyKeys(value, [
    'attemptId', 'episodeId', 'rulesVersion', 'sequence', 'at', 'mode', 'line', 'kind',
    'knowledge', 'srsDue', 'srsDueAt', 'action', 'completion', 'durationMs',
  ]) || value.rulesVersion !== 1 || !bounded(value.attemptId, 128) ||
    !bounded(value.episodeId, 128) || !natural(value.sequence) ||
    !natural(value.at, 8_640_000_000_000_000) || !oneOf(value.kind, kinds) ||
    (value.mode !== 'play' && value.mode !== 'recite')) return false;
  const { line, action, completion } = value;
  if (line !== null && (!record(line) || !onlyKeys(line, ['fileId', 'pathId', 'side', 'contentRevision', 'chessFingerprint']) || !bounded(line.fileId, 256) ||
    !bounded(line.pathId, 65_536) || !natural(line.contentRevision) ||
    (line.side !== null && line.side !== 'white' && line.side !== 'black') ||
    (line.chessFingerprint !== null && !bounded(line.chessFingerprint, 65_536)))) return false;
  if (action !== undefined && (!record(action) || !onlyKeys(action, ['ply', 'san', 'detail']) || !natural(action.ply) ||
    (action.detail !== undefined && !oneOf(action.detail, details)) ||
    (action.san !== undefined && !bounded(action.san, 256)))) return false;
  if (completion !== undefined && (!record(completion) || !onlyKeys(completion, ['credit', 'expectedPlies', 'observedPlies', 'contentRevision']) || !oneOf(completion.credit, credits) ||
    !natural(completion.expectedPlies) || !natural(completion.observedPlies) ||
    !natural(completion.contentRevision))) return false;
  if (value.kind === 'complete' && completion === undefined) return false;
  return (value.knowledge === undefined || oneOf(value.knowledge, knowledge)) &&
    (value.srsDue == null || typeof value.srsDue === 'boolean') &&
    (value.srsDueAt === undefined || natural(value.srsDueAt, 8_640_000_000_000_000)) &&
    (value.durationMs === undefined || natural(value.durationMs));
}
