/**
 * Private stores owned by one SQLite Essai session.
 * Each instance receives immutable storage bound to that session.
 * Closing the session retires the instances. A later owner gets new instances.
 */
import { bindActivitySessionsSessionStorage } from '../activitySessions/ActivitySessionsStore.ts';
import { sessionAnalysisStore } from '../analysis/sessionAnalysisStore.ts';
import { clearFavoritesCache } from '../defendDraw/favoritesStore.ts';
import { bindEndgameSessionStorage } from '../endgameTraining/persistence/EndgameTrainingStore.ts';
import { setActiveGameLibraryStore } from '../gameLibrary/activeLibraryStore.ts';
import { bindOpeningScoreSession } from '../openingScore/store.ts';
import { OpeningStatsStore } from '../openingStats/OpeningStatsStore.ts';
import { OpeningsCorpusKeyValueStorage } from '../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import { PgnCommentTranslationStore } from '../pgnComments/PgnCommentTranslationStore.ts';
import { PgnTranslationQueue } from '../pgnComments/PgnTranslationQueue.ts';
import { PreferencesStore } from '../preferences/PreferencesStore.ts';
import { ProfileStore } from '../profile/ProfileStore.ts';
import { PuzzleStreakStore } from '../puzzles/PuzzleStreakStore.ts';
import { ContinueLineRecentStorage } from '../continueLine/ContinueLineRecentStorage.ts';
import { QuestionFeedbackStore } from '../chessCulture/QuestionFeedbackStore.ts';
import { QuizHistoryStore } from '../chessCulture/QuizHistoryStore.ts';
import { OpeningEnrichmentStore } from '../repertoire/OpeningEnrichmentStore.ts';
import { OpeningFolderSheetStore } from '../repertoire/OpeningFolderSheetStore.ts';
import { OpeningMasteryStore } from '../repertoire/OpeningMasteryStore.ts';
import { OpeningReviewLineActivationStore } from '../repertoire/OpeningReviewLineActivationStore.ts';
import { RepertoireService } from '../repertoire/RepertoireService.ts';
import { invalidateFolderRepertoireCache } from '../repertoire/folderRepertoireCache.ts';
import { SqliteRepertoireStorage } from '../repertoire/storage/SqliteRepertoireStorage.ts';
import { invalidateTrainingPathsCache } from '../repertoire/trainingPathsCache.ts';
import { invalidateAllGameRepertoireReports } from '../gameRepertoireAnalysis/reportCache.ts';
import { bindAnyChessRecordsStorage } from '../records/AnyChessRecords.ts';
import { bindTheoreticalSessionStorage } from '../theoreticalEndgame/persistence/TheoreticalEndgameStore.ts';
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { SqlitePreviewError } from './errors.ts';
import { createGuestGameLibraryStore } from './guestLibraryStore.ts';
import { bindOwnerKeyValueStorage } from './guestKeyValueStorage.ts';
import {
  assertOwnerSessionActive,
  setOwnerSessionClosedListener,
  type OwnerSessionContext,
} from './ownerSessionContext.ts';
import {
  registerPrivateStoreResolver,
  requirePrivateSessionStores,
} from './privateStoreRegistry.ts';

type StoreBundle = {
  sessionId: number;
  alive: boolean;
  stores: Record<string, object>;
  queue: PgnTranslationQueue;
};

let bundle: StoreBundle | null = null;

function stale(): never {
  throw new SqlitePreviewError('sqlitepreview_stale_session');
}

function guardStore<T extends object>(store: T, alive: () => boolean): T {
  return new Proxy(store, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        if (!alive()) stale();
        return (value as (...inner: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}

function sessionStorage(session: OwnerSessionContext): KeyValueStorage {
  const fallback = bindOwnerKeyValueStorage(session);
  const dbProvider = async () => {
    assertOwnerSessionActive(session);
    const { acquireGuestDatabase } = await import('./guestAccess.ts');
    return acquireGuestDatabase(session);
  };
  return new OpeningsCorpusKeyValueStorage(fallback, dbProvider);
}

function clearPrivateCaches(): void {
  clearFavoritesCache();
  sessionAnalysisStore.reset();
  invalidateTrainingPathsCache();
  invalidateAllGameRepertoireReports();
  invalidateFolderRepertoireCache();
}

function unbindModuleStores(): void {
  bindActivitySessionsSessionStorage(null);
  bindEndgameSessionStorage(null);
  bindTheoreticalSessionStorage(null);
  bindAnyChessRecordsStorage(null);
  bindOpeningScoreSession(null);
  setActiveGameLibraryStore(null);
  clearPrivateCaches();
}

export function destroyOwnerPrivateStores(): void {
  if (bundle) {
    bundle.alive = false;
    bundle.queue.discardHeldWork();
  }
  bundle = null;
  unbindModuleStores();
}

function createBundle(session: OwnerSessionContext): StoreBundle {
  assertOwnerSessionActive(session);
  const storage = sessionStorage(session);
  const alive = () => bundle?.sessionId === session.id && bundle.alive === true;
  const translations = guardStore(new PgnCommentTranslationStore(storage), alive);
  const queue = new PgnTranslationQueue(storage, translations);
  const library = createGuestGameLibraryStore(session);
  const repertoire = new RepertoireService(
    new SqliteRepertoireStorage(
      async () => {
        assertOwnerSessionActive(session);
        const { acquireGuestDatabase } = await import('./guestAccess.ts');
        return acquireGuestDatabase(session);
      },
      storage,
    ),
  );
  const stores: Record<string, object> = {
    preferences: guardStore(new PreferencesStore(storage), alive),
    profile: guardStore(new ProfileStore(storage), alive),
    openingStats: guardStore(new OpeningStatsStore(storage), alive),
    openingMastery: guardStore(new OpeningMasteryStore(storage), alive),
    openingEnrichment: guardStore(new OpeningEnrichmentStore(storage), alive),
    openingFolderSheet: guardStore(new OpeningFolderSheetStore(storage), alive),
    openingReviewLineActivation: guardStore(new OpeningReviewLineActivationStore(storage), alive),
    repertoire: guardStore(repertoire, alive),
    pgnCommentTranslation: translations,
    pgnTranslationQueue: guardStore(queue, alive),
    puzzleStreak: guardStore(new PuzzleStreakStore(storage), alive),
    continueLineRecent: guardStore(new ContinueLineRecentStorage(storage), alive),
    questionFeedback: guardStore(new QuestionFeedbackStore(storage), alive),
    quizHistory: guardStore(new QuizHistoryStore(storage), alive),
    gameLibrary: library,
  };
  bindActivitySessionsSessionStorage(storage);
  bindEndgameSessionStorage(storage);
  bindTheoreticalSessionStorage(storage);
  bindAnyChessRecordsStorage(storage);
  bindOpeningScoreSession(session.owner);
  setActiveGameLibraryStore(library);
  clearPrivateCaches();
  return { sessionId: session.id, alive: true, stores, queue };
}

export function ensureOwnerPrivateStores(session: OwnerSessionContext): Record<string, object> {
  assertOwnerSessionActive(session);
  if (bundle && bundle.sessionId === session.id && bundle.alive) return bundle.stores;
  destroyOwnerPrivateStores();
  bundle = createBundle(session);
  requirePrivateSessionStores();
  return bundle.stores;
}

/** Install the live session stores before historical screens read them. */
export function installOwnerPrivateStores(session: OwnerSessionContext): void {
  ensureOwnerPrivateStores(session);
}

registerPrivateStoreResolver((session) => ensureOwnerPrivateStores(session));
setOwnerSessionClosedListener(() => {
  destroyOwnerPrivateStores();
});

