/**
 * In-memory session queue for intelligent / manual / random review runs.
 * Not persisted — rebuilt from strategy if the app restarts.
 *
 * Free-length sessions keep a soft plan for the first wave, then live picks
 * (see pickNext / pickIntelligentLive) use `usedKeys` for diversity.
 *
 * Lot 05 reliability: optional session scope (side + recursive folder ids)
 * is retained for the whole free session, including live recalculation and
 * next-line transitions. An empty scoped pool never expands to the full
 * repertoire.
 */
import type { OpeningRevisionSelectionStrategyId } from './config.ts';
import type { OpeningSessionPlan, OpeningSessionPlanItem } from './types.ts';
import { canRequeueFailedLine } from './select.ts';

/** Active training perimeter for the current free session. */
export type OpeningSessionScope = {
  /** Prefer white / black folders; `all` or omit = no side filter. */
  side?: 'white' | 'black' | 'all';
  /** Inclusive recursive folder id set; null/omit = no folder filter. */
  folderIds?: readonly string[] | null;
  /**
   * Explicit line keys (`fileId:pathId`). When set (including empty array),
   * live next-line picks stay inside this set and never silently widen.
   */
  lineKeys?: readonly string[] | null;
};

let plan: OpeningSessionPlan | null = null;
let cursor = 0;
const retryCounts = new Map<string, number>();
const usedKeys: string[] = [];
let lastKey: string | null = null;
let sessionScope: OpeningSessionScope | null = null;

export function setOpeningSessionPlan(next: OpeningSessionPlan | null): void {
  plan = next;
  cursor = 0;
  retryCounts.clear();
  usedKeys.length = 0;
  lastKey = null;
  if (next == null) sessionScope = null;
}

/** Bind or clear the free-session perimeter (does not clear the plan). */
export function setOpeningSessionScope(next: OpeningSessionScope | null): void {
  sessionScope = next;
}

export function getOpeningSessionScope(): OpeningSessionScope | null {
  return sessionScope;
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

/** True when a non-trivial perimeter is bound (side and/or folder family). */
export function openingSessionHasScope(): boolean {
  if (!sessionScope) return false;
  if (sessionScope.side && sessionScope.side !== 'all') return true;
  if (sessionScope.folderIds && sessionScope.folderIds.length > 0) return true;
  return false;
}

export function __resetOpeningSessionQueueForTests(): void {
  plan = null;
  cursor = 0;
  retryCounts.clear();
  usedKeys.length = 0;
  lastKey = null;
  sessionScope = null;
}
