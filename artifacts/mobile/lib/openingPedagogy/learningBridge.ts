/**
 * Bridge Learning UI to the pedagogical projection (Q5=C).
 * Legacy binary store is retained on disk but no longer defines acquisition.
 */
import type { ContinueLinePath } from '../continueLine/types.ts';
import { buildRepertoire } from '../repertoire/repertoireTree.ts';
import { openingLineKey, isPgnPriority } from '../repertoire/openingMastery.ts';
import { isGenericReviewLineName } from '../repertoire/reviewLineName.ts';
import { pgnFileDisplayName, type StoredPgnFile } from '../repertoire/storage/types.ts';
import type { PedagogicalLineState, PedagogicalStateId } from './types.ts';
import { PEDAGOGY_ACQUIRED_RCA_REQUIRED } from './config.ts';

export type OpeningLinePedagogyView = {
  path: ContinueLinePath;
  key: string;
  label: string;
  state: PedagogicalStateId;
  independentRcaCount: number;
  independentRcaNeeded: number;
  limitedHistoricalData: boolean;
  /** @deprecated binary mastered — true only when pedagogical state is acquired */
  mastered: boolean;
};

export type OpeningPgnPedagogyView = {
  fileId: string;
  displayName: string;
  priority: boolean;
  totalLines: number;
  acquiredLines: number;
  learningLines: number;
  consolidateLines: number;
  unworkedLines: number;
  /** Acquired / total for Learning card percent. */
  percentRounded: number;
  limitedHistoricalData: boolean;
  paths: ContinueLinePath[];
  lines: OpeningLinePedagogyView[];
  /** Legacy category mapping for existing filters. */
  category: 'unmastered' | 'partial' | 'mastered';
};

function lineLabel(path: ContinueLinePath): string {
  const stored = path.sourceLabel?.trim();
  if (stored && !isGenericReviewLineName(stored)) return stored;
  return path.sans.join(' ');
}

function categoryFromRatio(acquired: number, total: number): 'unmastered' | 'partial' | 'mastered' {
  if (total <= 0) return 'unmastered';
  const r = acquired / total;
  if (r < 0.5) return 'unmastered';
  if (r <= 0.95) return 'partial';
  return 'mastered';
}

export function describeOpeningPgnPedagogy(
  file: StoredPgnFile,
  statesByLineKey: ReadonlyMap<string, PedagogicalLineState>,
): OpeningPgnPedagogyView {
  const paths = buildRepertoire(file.pgnText).trainingPaths ?? [];
  const lines: OpeningLinePedagogyView[] = paths.map((path) => {
    const key = openingLineKey(file.id, path.id);
    const st =
      statesByLineKey.get(key) ??
      ({
        fileId: file.id,
        pathId: path.id,
        contentRevision: 0,
        state: 'unworked' as const,
        independentRcaCount: 0,
        everAcquired: false,
        presentations: [],
        limitedHistoricalData: false,
        independentRcaNeeded: PEDAGOGY_ACQUIRED_RCA_REQUIRED,
      } satisfies PedagogicalLineState);
    return {
      path,
      key,
      label: lineLabel(path),
      state: st.state,
      independentRcaCount: st.independentRcaCount,
      independentRcaNeeded: st.independentRcaNeeded,
      limitedHistoricalData: st.limitedHistoricalData,
      mastered: st.state === 'acquired',
    };
  });
  const acquiredLines = lines.filter((l) => l.state === 'acquired').length;
  const learningLines = lines.filter((l) => l.state === 'learning').length;
  const consolidateLines = lines.filter((l) => l.state === 'consolidate').length;
  const unworkedLines = lines.filter((l) => l.state === 'unworked').length;
  const totalLines = lines.length;
  const ratio = totalLines === 0 ? 0 : acquiredLines / totalLines;
  return {
    fileId: file.id,
    displayName: pgnFileDisplayName(file),
    priority: isPgnPriority(file),
    totalLines,
    acquiredLines,
    learningLines,
    consolidateLines,
    unworkedLines,
    percentRounded: Math.round(ratio * 100),
    limitedHistoricalData: lines.some((l) => l.limitedHistoricalData),
    paths,
    lines,
    category: categoryFromRatio(acquiredLines, totalLines),
  };
}

/** When binary writes are disabled, Review persistence is a no-op for mastery store. */
export const OPENING_BINARY_MASTERY_WRITES_ENABLED = false;

/**
 * Map pedagogical PGN view onto the legacy Learning card shape so existing
 * UI keeps working while acquisition is defined by the four pedagogical states.
 */
export function pedagogyViewAsLegacyMastery(
  view: OpeningPgnPedagogyView,
): {
  fileId: string;
  displayName: string;
  priority: boolean;
  category: 'unmastered' | 'partial' | 'mastered';
  totalLines: number;
  masteredLines: number;
  ratio: number;
  percentRounded: number;
  paths: ContinueLinePath[];
  lines: Array<{
    path: ContinueLinePath;
    key: string;
    label: string;
    mastered: boolean;
    recent: never[];
    pedagogicalState: PedagogicalStateId;
    independentRcaCount: number;
    independentRcaNeeded: number;
    limitedHistoricalData: boolean;
  }>;
  limitedHistoricalData: boolean;
  acquiredLines: number;
  learningLines: number;
  consolidateLines: number;
  unworkedLines: number;
} {
  return {
    fileId: view.fileId,
    displayName: view.displayName,
    priority: view.priority,
    category: view.category,
    totalLines: view.totalLines,
    masteredLines: view.acquiredLines,
    ratio: view.totalLines === 0 ? 0 : view.acquiredLines / view.totalLines,
    percentRounded: view.percentRounded,
    paths: view.paths,
    lines: view.lines.map((l) => ({
      path: l.path,
      key: l.key,
      label: l.label,
      mastered: l.mastered,
      recent: [],
      pedagogicalState: l.state,
      independentRcaCount: l.independentRcaCount,
      independentRcaNeeded: l.independentRcaNeeded,
      limitedHistoricalData: l.limitedHistoricalData,
    })),
    limitedHistoricalData: view.limitedHistoricalData,
    acquiredLines: view.acquiredLines,
    learningLines: view.learningLines,
    consolidateLines: view.consolidateLines,
    unworkedLines: view.unworkedLines,
  };
}

/** Short FR/EN-agnostic progression payload for a single line. */
export function describeLinePedagogyProgress(state: PedagogicalLineState): {
  state: PedagogicalStateId;
  independentRcaCount: number;
  independentRcaNeeded: number;
  limitedHistoricalData: boolean;
  everAcquired: boolean;
} {
  return {
    state: state.state,
    independentRcaCount: state.independentRcaCount,
    independentRcaNeeded: state.independentRcaNeeded,
    limitedHistoricalData: state.limitedHistoricalData,
    everAcquired: state.everAcquired,
  };
}
