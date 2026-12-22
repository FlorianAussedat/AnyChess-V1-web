/**
 * Nommer le coup — 60-second principal record store.
 *
 * Legacy per-response-second buckets remain on `StorageKeys.moveNamingRecords`
 * (v1) and are preserved but no longer written by the new session model.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { captureOperationStorage } from '../sqlitePreview/ownerStorageOperation.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { loadStoredJson } from '../storage/safeParse.ts';
import {
  numberField,
  readScoreDocument,
  resetScoreDocument,
  stampScalar,
  updateScoreDocument,
} from '../records/scoreDocument.ts';

const KEY = StorageKeys.moveNamingSession60.key;

export type MoveNamingSession60Record = {
  best: number;
};

function defaults(): MoveNamingSession60Record {
  return { best: 0 };
}

function validate(parsed: unknown): MoveNamingSession60Record | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const best = (parsed as { best?: unknown }).best;
  if (typeof best !== 'number' || !Number.isFinite(best) || best < 0) return null;
  return { best: Math.floor(best) };
}

export class MoveNamingRecordsStore {
  private readonly storage: KeyValueStorage;

  constructor(storage: KeyValueStorage) {
    this.storage = storage;
  }

  private bound(): KeyValueStorage {
    return captureOperationStorage(this.storage);
  }

  async loadBest(): Promise<number> {
    const doc = await readScoreDocument(this.bound(), KEY);
    const checked = validate(doc);
    return checked?.best ?? defaults().best;
  }

  /** Persist best score for the 60-second mode; returns the updated best. */
  async saveScore(
    score: number,
    hooks?: { afterRead?: () => Promise<void> },
  ): Promise<number> {
    const candidate = Math.max(0, Math.floor(score));
    const at = new Date().toISOString();
    const storage = this.bound();
    const doc = await updateScoreDocument(
      storage,
      KEY,
      (current) => {
        const best = Math.max(numberField(current, 'best'), candidate);
        stampScalar(current, 'best', best, at);
      },
      hooks,
    );
    return numberField(doc, 'best');
  }

  async reset(at = new Date().toISOString()): Promise<void> {
    await updateScoreDocument(this.bound(), KEY, (current) => {
      resetScoreDocument(current, at, ['best'], []);
    });
  }

  // ── Legacy v1 API (read/reset only — no longer written by sessions) ──────

  /** @deprecated Legacy buckets by response seconds — preserved for migration safety. */
  async load(): Promise<Record<number, number>> {
    const storage = this.bound();
    const legacyKey = StorageKeys.moveNamingRecords.key;
    const result = await loadStoredJson(
      storage,
      legacyKey,
      Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, 0])) as Record<number, number>,
      (parsed) => {
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
        return {
          ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, 0])),
          ...(parsed as Record<number, number>),
        };
      },
    );
    return result.value;
  }

  /** @deprecated No-op for new model callers; kept so old tests compile during transition. */
  async saveScoreLegacy(responseSeconds: number, score: number): Promise<Record<number, number>> {
    if (!Number.isInteger(responseSeconds) || responseSeconds < 1 || responseSeconds > 10) {
      throw new Error('Le délai doit être compris entre 1 et 10 secondes.');
    }
    const storage = this.bound();
    const records = await this.load();
    records[responseSeconds] = Math.max(records[responseSeconds] ?? 0, score);
    await storage.setItem(StorageKeys.moveNamingRecords.key, JSON.stringify(records));
    return records;
  }

  async resetCategory(responseSeconds: number): Promise<Record<number, number>> {
    if (!Number.isInteger(responseSeconds) || responseSeconds < 1 || responseSeconds > 10) {
      throw new Error('Le délai doit être compris entre 1 et 10 secondes.');
    }
    const storage = this.bound();
    const records = await this.load();
    records[responseSeconds] = 0;
    await storage.setItem(StorageKeys.moveNamingRecords.key, JSON.stringify(records));
    return records;
  }

  async resetLegacy(): Promise<void> {
    await this.bound().removeItem(StorageKeys.moveNamingRecords.key);
  }
}

/** @deprecated Alias — prefer MoveNamingSession60Record. */
export type MoveNamingRecords = Record<number, number>;
