/**
 * Lot 13C ter — hub / review / daily-programme removal contracts (not Android proof).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

describe('Lot 13C ter openings UX', () => {
  it('removes Mon entraînement / programme du jour from hub', () => {
    const hub = read('app/openings/index.tsx');
    assert.doesNotMatch(hub, /openings-hub-training/);
    assert.doesNotMatch(hub, /openings\/training/);
    assert.doesNotMatch(hub, /openings-hub-summary/);
    assert.doesNotMatch(hub, /hubSummaryFolders/);
    assert.match(hub, /openings-hub-review/);
    assert.match(hub, /hubReviewCta/);
    assert.match(hub, /hubMyRepertoire/);
    assert.match(hub, /hubAnalyzeGames/);
    assert.match(hub, /openings-hub-personal-games/);
  });

  it('redirects legacy training route to review', () => {
    const training = read('app/openings/training.tsx');
    assert.match(training, /router\.replace\('\/openings\/review'/);
    assert.match(training, /openings-training-redirect/);
  });

  it('review offers only Intelligent / Manuel / Aléatoire with 5/10/20', () => {
    const review = read('app/openings/review.tsx');
    assert.match(review, /UI_STRATEGIES[\s\S]*'intelligent'[\s\S]*'manual'[\s\S]*'random'/);
    assert.doesNotMatch(
      review,
      /UI_STRATEGIES\s*=\s*\[[^\]]*frequent-errors/,
    );
    assert.match(review, /review-length-\$\{n\}/);
    assert.match(review, /n === 5 \|\| n === 10 \|\| n === 20/);
    assert.match(review, /reviewSelectAtLeastOne/);
    assert.match(review, /reviewLinesToWork/);
  });



  it('progression no longer exposes Que travailler maintenant', () => {
    const stats = read('app/openings/stats.tsx');
    assert.doesNotMatch(stats, /stats-what-to-work/);
    assert.doesNotMatch(stats, /statsWhatToWorkNow/);
    assert.doesNotMatch(stats, /\/openings\/training/);
    assert.match(stats, /stats-link-review/);
  });

  it('keeps openingTraining lib for engine consumers but hub does not import it', () => {
    const hub = read('app/openings/index.tsx');
    assert.doesNotMatch(hub, /openingTraining/);
    assert.ok(read('lib/openingTraining/buildProgramme.ts').length > 0);
  });
});
