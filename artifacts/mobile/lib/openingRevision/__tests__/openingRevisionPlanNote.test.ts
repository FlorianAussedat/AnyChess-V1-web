/**
 * Contract tests for revision menu copy keys and plan-note priority.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { translate } from '../../i18n/messages.ts';
import { buildOpeningSessionPlan } from '../select.ts';
import { fixedOpeningRevisionClock } from '../clock.ts';
import { revisionPlanMessageKey } from '../planNote.ts';
import type { OpeningRevisionCandidate } from '../types.ts';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');

function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

function candidate(pathId: string): OpeningRevisionCandidate {
  return {
    folderId: 'f',
    fileId: 'file',
    pathId,
    side: 'white',
    contentRevision: 1,
    displayName: pathId,
    pathSans: [],
    state: {
      fileId: 'file',
      pathId,
      exerciseMode: 'review',
      contentRevision: 1,
      trainingSide: 'white',
      scorePercent: null,
      status: 'new',
      intervalIndex: -1,
      intervalDays: null,
      nextDueAtIso: null,
      lastReviewedAtIso: null,
      lastIndependentSuccessAtIso: null,
      independentSuccessCount: 0,
      consecutiveIndependentPerfect: 0,
      outcomeHistory: [],
      selectionHint: null,
      algorithmVersion: 1,
    },
  };
}

describe('revision plan note priority', () => {
  const clock = fixedOpeningRevisionClock('2024-06-10T00:00:00.000Z');

  it('prefers all-new over no-due when both notes are present', () => {
    const plan = buildOpeningSessionPlan({
      strategy: 'intelligent',
      candidates: [candidate('a'), candidate('b')],
      count: 5,
      clock,
    });
    assert.ok(plan.notes.includes('all-new'));
    assert.ok(plan.notes.includes('no-due'));
    assert.equal(revisionPlanMessageKey(plan), 'openings.revisionAllNew');
  });

  it('maps manual-empty before empty items', () => {
    const plan = buildOpeningSessionPlan({
      strategy: 'manual',
      candidates: [candidate('a')],
      manualKeys: [],
      count: 5,
      clock,
    });
    assert.ok(plan.notes.includes('manual-empty'));
    assert.equal(revisionPlanMessageKey(plan), 'openings.revisionManualEmpty');
  });
});

describe('revision strategy copy keys', () => {
  it('exposes FR/EN strategy title and descriptions', () => {
    assert.equal(translate('fr', 'openings.strategyTitle'), 'Comment choisir les lignes ?');
    assert.equal(translate('en', 'openings.strategyTitle'), 'How to pick lines?');
    assert.match(translate('fr', 'openings.strategyDescIntelligent'), /lignes dues/);
    assert.match(translate('en', 'openings.strategyDescIntelligent'), /due or fragile/i);
    assert.match(translate('fr', 'openings.revisionNoneDue'), /à jour/i);
    assert.match(translate('en', 'openings.revisionNoneDue'), /up to date/i);
  });

  it('review screen wires strategy descriptions', () => {
    const src = read('app/openings/review.tsx');
    assert.match(src, /review-strategy-\$\{id\}/);
    assert.match(src, /review-strategies/);
    assert.match(src, /strategyLabel\(id\)/);
    assert.match(src, /strategyDescription\(id\)/);
    assert.match(src, /review-strategy-desc-\$\{id\}/);
    assert.match(src, /openings\.strategyDescIntelligent/);
    assert.match(src, /revisionPlanMessageKey/);
    assert.match(translate('fr', 'openings.strategyDescIntelligent'), /lignes dues/);
  });
});
