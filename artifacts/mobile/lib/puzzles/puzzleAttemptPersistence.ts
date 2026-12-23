/**
 * Persist one finished puzzle attempt.
 * History and streak writes are independent. A retry repeats only the part
 * that has not been confirmed, so a later success cannot increment the streak twice.
 */
import type { PuzzleHistoryStorage } from './PuzzleHistoryStorage.ts';
import type { PuzzleStreakStore } from './PuzzleStreakStore.ts';
import type { PuzzleHistoryRecord } from './types.ts';

export interface PuzzleAttemptPersistRequest {
  history: PuzzleHistoryRecord | null;
  streak: { bandId: string; solved: boolean } | null;
  appendHistory: PuzzleHistoryStorage['appendHistory'];
  recordResult: PuzzleStreakStore['recordResult'];
}

export interface PuzzleAttemptPersistResult {
  historySaved: boolean;
  streakSaved: boolean;
  streak: { current: number; best: number } | null;
  failed: boolean;
}

type PendingAttempt = {
  history: PuzzleHistoryRecord | null;
  historyDone: boolean;
  streak: { bandId: string; solved: boolean } | null;
  streakDone: boolean;
  appendHistory: PuzzleHistoryStorage['appendHistory'];
  recordResult: PuzzleStreakStore['recordResult'];
  streakResult: { current: number; best: number } | null;
};

export class PuzzleAttemptPersistence {
  private readonly queue: PendingAttempt[] = [];
  private chain: Promise<void> = Promise.resolve();

  enqueue(request: PuzzleAttemptPersistRequest): void {
    this.queue.push({
      history: request.history,
      historyDone: request.history == null,
      streak: request.streak,
      streakDone: request.streak == null,
      appendHistory: request.appendHistory,
      recordResult: request.recordResult,
      streakResult: null,
    });
  }

  hasPending(): boolean {
    return this.queue.some((item) => !item.historyDone || !item.streakDone);
  }

  flush(): Promise<PuzzleAttemptPersistResult> {
    const run = this.chain.then(() => this.run());
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async run(): Promise<PuzzleAttemptPersistResult> {
    let streak: { current: number; best: number } | null = null;
    let failed = false;

    for (const item of this.queue) {
      if (!item.historyDone && item.history) {
        try {
          await item.appendHistory(item.history);
          item.historyDone = true;
        } catch {
          failed = true;
        }
      }
      if (!item.streakDone && item.streak) {
        try {
          item.streakResult = await item.recordResult(item.streak.bandId, item.streak.solved);
          item.streakDone = true;
        } catch {
          failed = true;
        }
      }
      if (item.streakResult) streak = item.streakResult;
    }

    for (let index = this.queue.length - 1; index >= 0; index -= 1) {
      const item = this.queue[index];
      if (item && item.historyDone && item.streakDone) this.queue.splice(index, 1);
    }

    return {
      historySaved: this.queue.every((item) => item.historyDone),
      streakSaved: this.queue.every((item) => item.streakDone),
      streak,
      failed: failed || this.hasPending(),
    };
  }
}
