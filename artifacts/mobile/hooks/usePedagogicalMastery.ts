/**
 * Load ledger + derive pedagogical states for Learning / study screens (Q5=C).
 */
import { useCallback, useEffect, useState } from 'react';
import { openingStatsStore } from '@/lib/openingStats';
import { openingMasteryStore } from '@/lib/repertoire';
import { openingLineKey } from '@/lib/repertoire/openingMastery';
import { openingEnrichmentStore } from '@/lib/repertoire/OpeningEnrichmentStore';
import {
  derivePedagogicalStates,
  type PedagogicalLineState,
} from '@/lib/openingPedagogy';
import type { StoredPgnFile } from '@/lib/repertoire';
import { cachedTrainingPathsForPgn } from '@/lib/repertoire/trainingPathsCache';

export function usePedagogicalMastery(files: readonly StoredPgnFile[]) {
  const [tick, setTick] = useState(0);
  const [states, setStates] = useState<Map<string, PedagogicalLineState>>(
    () => new Map(),
  );
  const [ready, setReady] = useState(false);

  const reload = useCallback(async () => {
    try {
      await Promise.all([
        openingStatsStore.loadAll().catch(() => ({ sessions: [], events: [] })),
        openingMasteryStore.ensureLoaded().catch(() => {}),
        openingEnrichmentStore.ensureLoaded().catch(() => {}),
      ]);
      const { sessions, events } = await openingStatsStore.loadAll();
      const lines: { fileId: string; pathId: string; contentRevision?: number }[] =
        [];
      const legacy = new Map<string, readonly unknown[]>();
      const snap = openingMasteryStore.getSnapshot();
      for (const file of files) {
        const paths = cachedTrainingPathsForPgn(file.pgnText);
        const rev = openingEnrichmentStore.contentRevisionFor(file.id);
        for (const path of paths) {
          lines.push({
            fileId: file.id,
            pathId: path.id,
            contentRevision: rev,
          });
          const hist = snap.lines[openingLineKey(file.id, path.id)]?.recent;
          if (hist?.length) {
            legacy.set(`${file.id}:${path.id}`, hist);
          }
        }
      }
      const next = derivePedagogicalStates({
        sessions,
        events,
        lines,
        legacyBinaryHistoryByLine: legacy,
      });
      setStates(next);
      setTick((n) => n + 1);
      setReady(true);
    } catch {
      setReady(true);
    }
  }, [files]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { ready, tick, states, reload };
}
