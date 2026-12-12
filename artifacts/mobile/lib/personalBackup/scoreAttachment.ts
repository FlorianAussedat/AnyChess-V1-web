import { stableJson } from '../cloud/documentEquality.ts';
import { isScoreEvent } from '../openingScore/eventValidation.ts';
import type { ScoreEvent } from '../openingScore/score.ts';
import { sha256Hex, utf8ByteLength } from './integrity.ts';

export type ScoreAttachment = {
  version: 1;
  ownerId: string;
  events: ScoreEvent[];
  digest: string;
};

export const MAX_SCORE_ATTACHMENT_EVENTS = 100_000;
export const MAX_SCORE_ATTACHMENT_BYTES = 48 * 1024 * 1024;

export async function buildScoreAttachment(ownerId: string, events: ScoreEvent[]): Promise<ScoreAttachment> {
  const attachment = { version: 1 as const, ownerId, events };
  if (!ownerId || events.length > MAX_SCORE_ATTACHMENT_EVENTS || !events.every(isScoreEvent)) {
    throw new Error('invalid_score_attachment');
  }
  const data = stableJson(attachment);
  if (utf8ByteLength(data) > MAX_SCORE_ATTACHMENT_BYTES) throw new Error('score_attachment_too_large');
  return { ...attachment, digest: await sha256Hex(data) };
}

export async function validateScoreAttachment(value: unknown, ownerId: string): Promise<boolean> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { version, ownerId: owner, events, digest } = value as Partial<ScoreAttachment>;
  if (version !== 1 || owner !== ownerId || !Array.isArray(events) ||
    events.length > MAX_SCORE_ATTACHMENT_EVENTS || !events.every(isScoreEvent) ||
    typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) return false;
  const keys = new Set<string>();
  for (const event of events) {
    const key = JSON.stringify([event.attemptId, event.sequence]);
    if (keys.has(key)) return false;
    keys.add(key);
  }
  const data = stableJson({ version, ownerId: owner, events });
  return utf8ByteLength(data) <= MAX_SCORE_ATTACHMENT_BYTES && digest === await sha256Hex(data);
}
