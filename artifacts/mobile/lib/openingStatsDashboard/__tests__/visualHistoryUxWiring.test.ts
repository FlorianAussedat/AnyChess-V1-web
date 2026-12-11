/**
 * Source wiring guards for visual history / discovery / calendar UX.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { translate } from '../../i18n/messages.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');

function read(rel: string): string {
  return readFileSync(join(root, rel), 'utf8');
}

describe('visual history UX wiring', () => {
  it('progress keeps acquisitions in knowledge and wires the exclusive score quality chart', () => {
    const stats = read('app/openings/stats.tsx');
    const score = read('components/openings/RevisionScore.tsx');
    assert.match(stats, /stats-progress-acquisitions/);
    assert.match(stats, /opening-score-progress/);
    assert.match(score, /current\.perfect, current\.corrected, current\.assisted, current\.revealed/);
    assert.match(score, /current\.interruptions/);
  });

  it('overview wires discovery, visual history and calendar (no daily work tab)', () => {
    const stats = read('app/openings/stats.tsx');
    assert.match(stats, /VisualExerciseHistoryStrip/);
    assert.match(stats, /ActivityCalendarSection/);
    assert.match(stats, /discovery\.discovered/);
    assert.doesNotMatch(stats, /statsWhatToWorkNow/);
    assert.doesNotMatch(stats, /openWork\(item.key\)/);
    assert.match(stats, /stats-link-review/);
  });


  it('recent lines and list use pedagogical labels, not fragile/mastered', () => {
    const recent = read('components/openings/stats/RecentTrainedLinesSection.tsx');
    assert.match(recent, /pedagogicalState/);
    assert.doesNotMatch(recent, /masteryStatusFragile|masteryStatusMastered/);
    const stats = read('app/openings/stats.tsx');
    assert.match(stats, /labels\[item.pedagogicalState\]/);
    assert.doesNotMatch(stats, /masteryStatusFragile/);
  });

  it('line fiche exposes validations, visual strip and modality', () => {
    const line = read('app/openings/stats-line.tsx');
    assert.match(line, /stats-line-validations/);
    assert.match(line, /VisualExerciseHistoryStrip/);
    assert.match(line, /modalityPerformance/);
    assert.match(line, /statsNoDataYet|statsModalityUnclassifiedSessions|lineModalityUntrained/);
    assert.match(line, /exerciseUnaidedRate|unaidedRate/);
    assert.match(line, /stats-attempt/);
  });

  it('visual strip uses four-way results and legend', () => {
    const strip = read('components/openings/stats/VisualExerciseHistoryStrip.tsx');
    assert.match(strip, /exerciseResultColor/);
    assert.match(strip, /exerciseResultPerfect/);
    assert.match(strip, /showDistribution/);
    assert.match(strip, /onOpenAttempt/);
    // Empty categories (esp. assisted) must not clutter the legend.
    assert.match(strip, /filter\(\(\[, count\]\) => count > 0\)/);
  });

  it('line deep-links stay available after removing Que travailler maintenant', () => {
    const stats = read('app/openings/stats.tsx');
    assert.doesNotMatch(stats, /unworkedLineKeys\[0\]/);
    assert.doesNotMatch(stats, /stats-what-to-work/);
    assert.match(stats, /new URLSearchParams\(\{ fileId, pathId/);
  });


  it('FR/EN copy for new indicators', () => {
    assert.match(translate('fr', 'openings.statsVisualHistoryTitle'), /dernières tentatives/i);
    assert.match(translate('en', 'openings.statsVisualHistoryTitle'), /recent attempts/i);
    assert.match(translate('fr', 'openings.statsActivityCalendarTitle'), /activité/i);
    assert.match(translate('en', 'openings.statsSoonAcquiredTitle'), /nearly acquired/i);
    assert.match(translate('fr', 'openings.statsHelpDiscovered'), /découvert/i);
    assert.equal(translate('fr', 'openings.statsSectionWeak'), 'Difficultés');
    assert.equal(translate('en', 'openings.statsSectionWeak'), 'Difficulties');
    assert.match(translate('fr', 'openings.statsNoDifficultiesTitle'), /difficulté/i);
    assert.match(translate('fr', 'openings.statsRepertoireNowHint'), /répertoire/i);
    assert.match(translate('fr', 'openings.statsPeriodScopeHint'), /période/i);
  });

  it('by-opening section renders folder pedagogy bars', () => {
    const stats = read('app/openings/stats.tsx');
    assert.match(stats, /stats-folder-\$\{folder.folderId\}/);
    assert.match(stats, /folderPedagogy/);
    assert.match(stats, /PedagogicalDistributionBar/);
  });

  it('modality gate accepts interrupted evaluable plies', () => {
    const line = read('app/openings/stats-line.tsx');
    assert.match(line, /statsModalityPartialSample/);
    assert.match(line, /firstTryRate\.denominator/);
  });
});
