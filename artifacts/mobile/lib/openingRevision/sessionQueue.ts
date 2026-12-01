/**
 * In-memory session queue for intelligent / manual review runs.
 * Not persisted — rebuilt from strategy if the app restarts.
 */
import type { OpeningRevisionSelectionStrategyId } from './config.ts';
import type { OpeningSessionPlan, OpeningSessionPlanItem } from './types.ts';
import { canRequeueFailedLine } from './select.ts';

let plan: OpeningSessionPlan | null = null;
let cursor = 0;
const retryCounts = new Map<string, number>();

export function setOpeningSessionPlan(next: OpeningSessionPlan | null): void {
  plan = next;
  cursor = 0;
  retryCounts.clear();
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
}
