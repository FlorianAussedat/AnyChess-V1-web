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
  it('stats chart uses perfectAttemptRate for perfect metric', () => {
    const stats = read('app/openings/stats.tsx');
    assert.match(stats, /perfectAttemptRate/);
    assert.doesNotMatch(
      stats,
      /Perfect-attempt rate reuses autonomousRate/,
    );
    // The perfect branch must not fall back to autonomousRate.
    assert.match(
      stats,
      /metric === 'firstTry' \? p\.firstTryRate : p\.perfectAttemptRate/,
    );
  });

  it('overview wires discovery, soon-acquired, visual history and calendar', () => {
    const stats = read('app/openings/stats.tsx');
    assert.match(stats, /VisualExerciseHistoryStrip/);
    assert.match(stats, /ActivityCalendarSection/);
    assert.match(stats, /model\.discovery/);
    assert.match(stats, /model\.soonAcquired/);
    assert.match(stats, /model\.periodComparison/);
    assert.match(stats, /stats-work-soon|stats-soon-acquired|statsWhatToWorkNow/);
  });

  it('recent lines and list use pedagogical labels, not fragile/mastered', () => {
    const recent = read('components/openings/stats/RecentTrainedLinesSection.tsx');
    assert.match(recent, /pedagogicalState/);
    assert.doesNotMatch(recent, /masteryStatusFragile|masteryStatusMastered/);
    const stats = read('app/openings/stats.tsx');
    assert.match(stats, /pedagogyLabelKey/);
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

  it('what-to-work unworked opens a concrete never-trained line', () => {
    const stats = read('app/openings/stats.tsx');
    assert.match(stats, /unworkedLineKeys\[0\]/);
    assert.match(stats, /stats-line\?fileId=/);
  });

  it('FR/EN copy for new indicators', () => {
    assert.match(translate('fr', 'openings.statsVisualHistoryTitle'), /derniers exercices/i);
    assert.match(translate('en', 'openings.statsVisualHistoryTitle'), /recent exercises/i);
    assert.match(translate('fr', 'openings.statsActivityCalendarTitle'), /activité/i);
    assert.match(translate('en', 'openings.statsSoonAcquiredTitle'), /nearly acquired/i);
    assert.match(translate('fr', 'openings.statsHelpDiscovered'), /découvert/i);
  });
});
