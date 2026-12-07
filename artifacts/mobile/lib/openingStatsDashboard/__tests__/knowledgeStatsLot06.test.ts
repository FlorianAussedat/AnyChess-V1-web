/**
 * Lot 06 — knowledge / activation orthogonality + folder activation fields.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  aggregateFolderPedagogy,
  countPedagogicalStates,
} from '../../openingPedagogy/index.ts';
import type { PedagogicalLineState } from '../../openingPedagogy/types.ts';

function ped(
  fileId: string,
  pathId: string,
  state: PedagogicalLineState['state'],
): PedagogicalLineState {
  return {
    fileId,
    pathId,
    contentRevision: 1,
    state,
    independentRcaCount: state === 'acquired' ? 3 : 0,
    everAcquired: state === 'acquired' || state === 'consolidate',
    presentations: [],
    limitedHistoricalData: false,
    independentRcaNeeded: 0,
  };
}

describe('Lot 06 knowledge vs activation', () => {
  it('pedagogy categories remain exclusive and sum to total', () => {
    const states = [
      ped('f1', 'a', 'acquired'),
      ped('f1', 'b', 'consolidate'),
      ped('f1', 'c', 'learning'),
      ped('f1', 'd', 'unworked'),
      ped('f2', 'e', 'acquired'),
    ];
    const counts = countPedagogicalStates(states);
    assert.equal(counts.total, 5);
    assert.equal(
      counts.acquired + counts.consolidate + counts.learning + counts.unworked,
      counts.total,
    );
  });

  it('folder aggregation exposes activatedLines separately from knowledge', () => {
    const folders = [
      {
        id: 'root',
        name: 'Blancs',
        side: 'white' as const,
        enabled: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'child',
        name: 'Italienne',
        parentId: 'root',
        side: 'white' as const,
        enabled: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    const states = new Map<string, PedagogicalLineState>([
      ['f1:p1', ped('f1', 'p1', 'acquired')],
      ['f1:p2', ped('f1', 'p2', 'unworked')],
      ['f2:p1', ped('f2', 'p1', 'learning')],
    ]);
    const lineFolderByKey = new Map([
      ['f1:p1', 'child'],
      ['f1:p2', 'child'],
      ['f2:p1', 'root'],
    ]);
    const activatedByLineKey = new Map([
      ['f1:p1', false], // acquired but deactivated
      ['f1:p2', true], // never worked but activated
      ['f2:p1', true],
    ]);
    const rows = aggregateFolderPedagogy({
      folders: folders as never,
      lineFolderByKey,
      states,
      activatedByLineKey,
      lastActivityByLineKey: new Map([['f1:p1', '2026-06-01T12:00:00.000Z']]),
    });
    const child = rows.find((r) => r.folderId === 'child')!;
    assert.equal(child.counts.acquired, 1);
    assert.equal(child.counts.unworked, 1);
    assert.equal(child.activatedLines, 1);
    assert.equal(child.lastActivityAtIso, '2026-06-01T12:00:00.000Z');
    const root = rows.find((r) => r.folderId === 'root')!;
    // Root includes descendants.
    assert.equal(root.counts.total, 3);
    assert.equal(root.activatedLines, 2);
  });
});
