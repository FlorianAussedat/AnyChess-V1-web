/**
 * In-memory session queue for intelligent / manual / random review runs.
 * Not persisted — rebuilt from strategy if the app restarts.
 *
 * Free-length sessions keep a soft plan for the first wave, then live picks
 * (see pickNext / pickIntelligentLive) use `usedKeys` for diversity.
 */
import type { OpeningRevisionSelectionStrategyId } from './config.ts';
import type { OpeningSessionPlan, OpeningSessionPlanItem } from './types.ts';
import { canRequeueFailedLine } from './select.ts';

let plan: OpeningSessionPlan | null = null;
let cursor = 0;
const retryCounts = new Map<string, number>();
const usedKeys: string[] = [];
let lastKey: string | null = null;

export function setOpeningSessionPlan(next: OpeningSessionPlan | null): void {
  plan = next;
  cursor = 0;
  retryCounts.clear();
  usedKeys.length = 0;
  lastKey = null;
}

export function getOpeningSessionPlan(): OpeningSessionPlan | null {
  return plan;
}

export function peekOpeningSessionItem(): OpeningSessionPlanItem | null {
  if (!plan || cursor >= plan.items.length) return null;
  return plan.items[cursor] ?? null;
}

export function consumeOpeningSessionItem(): OpeningSessionPlanItem | null {
  const item = peekOpeningSessionItem();
  if (!item) return null;
  cursor += 1;
  return item;
}

export function remainingOpeningSessionCount(): number {
  if (!plan) return 0;
  return Math.max(0, plan.items.length - cursor);
}

export function recordOpeningSessionUse(fileId: string, pathId: string): void {
  const key = `${fileId}:${pathId}`;
  usedKeys.push(key);
  lastKey = key;
  if (usedKeys.length > 256) usedKeys.splice(0, usedKeys.length - 256);
}

export function openingSessionUsedKeys(): readonly string[] {
  return usedKeys;
}

export function openingSessionLastKey(): string | null {
  return lastKey;
}

export function requeueFailedOpeningLine(fileId: string, pathId: string): boolean {
  if (!plan) return false;
  const key = `${fileId}:${pathId}`;
  if (!canRequeueFailedLine(key, retryCounts)) return false;
  const item = plan.items.find((i) => i.candidate.fileId === fileId && i.candidate.pathId === pathId);
  if (!item) return false;
  retryCounts.set(key, (retryCounts.get(key) ?? 0) + 1);
  plan = {
    ...plan,
    items: [...plan.items, { ...item, reason: 'fragile' }],
  };
  return true;
}

export function openingSessionStrategy(): OpeningRevisionSelectionStrategyId | null {
  return plan?.strategy ?? null;
}

export function __resetOpeningSessionQueueForTests(): void {
  plan = null;
  cursor = 0;
  retryCounts.clear();
  usedKeys.length = 0;
  lastKey = null;
}
