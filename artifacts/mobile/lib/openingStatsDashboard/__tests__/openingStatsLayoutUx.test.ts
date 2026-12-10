/**
 * Layout / loading UX regression for openings statistics (Pixel 8 Pro recipe).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');
function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

describe('stats filter chrome layout contract', () => {
  it('locks horizontal filter scrolls against flex growth/shrink', () => {
    const chrome = read('components/openings/stats/OpeningStatsFilterChrome.tsx');
    assert.match(chrome, /flexGrow:\s*0/);
    assert.match(chrome, /flexShrink:\s*0/);
    assert.match(chrome, /minHeight:\s*DesignTokens\.minTouchTarget/);
    assert.match(chrome, /alignItems:\s*'center'/);
    // Every horizontal ScrollView in chrome uses the locked style
    const hScrollUses = [...chrome.matchAll(/style=\{styles\.hScroll\}/g)];
    assert.ok(hScrollUses.length >= 3, `expected locked hScroll styles, got ${hScrollUses.length}`);
  });

  it('separates navigation, period, and repertoire filter zones', () => {
    const chrome = read('components/openings/stats/OpeningStatsFilterChrome.tsx');
    assert.match(chrome, /stats-section-tabs/);
    assert.match(chrome, /stats-period-row/);
    assert.match(chrome, /stats-repertoire-toggle/);
    assert.match(chrome, /stats-repertoire-summary/);
    assert.match(chrome, /stats-side-row/);
    // Unified 0.0.8: mode filter removed from main stats chrome
    assert.doesNotMatch(chrome, /stats-mode-row/);
    assert.match(chrome, /stats-tag-search/);
    assert.match(chrome, /resetOpeningStatsFilters/);
  });

  it('does not stretch OptionChip vertically for this layout fix', () => {
    const chip = read('components/ui/OptionChip.tsx');
    assert.doesNotMatch(chip, /flexGrow/);
    assert.doesNotMatch(chip, /minHeight:\s*200/);
    // Truncation guard is opt-in (preventClip), not a global default
    assert.match(chip, /preventClip\s*=\s*false/);
  });
});

describe('stats screen loading vs content isolation', () => {
  it('keeps filter chrome outside the loading content pane', () => {
    const src = read('app/openings/stats.tsx');
    assert.match(src, /OpeningStatsFilterChrome/);
    assert.match(src, /stats-content-loading/);
    assert.match(src, /stats-content-pane/);
    assert.match(src, /stats-refreshing/);
    // Chrome and content are siblings in the main column — loading is only inside renderContent()
    assert.match(
      src,
      /<OpeningStatsFilterChrome[\s\S]*?\/>\s*\{renderContent\(\)\}/,
    );
    assert.match(src, /const renderContent = \(\) => \{/);
    assert.match(src, /testID="stats-content-loading"/);
  });

  it('guards against stale dashboard responses', () => {
    const src = read('app/openings/stats.tsx');
    assert.match(src, /requestSeq/);
    assert.match(src, /seq !== requestSeq\.current/);
    assert.match(src, /hasModelRef/);
    assert.match(src, /setRefreshing/);
  });

  it('does not put period/side chips in a growing horizontal ScrollView sibling of flex content', () => {
    const src = read('app/openings/stats.tsx');
    // Old pattern: bare horizontal ScrollView without flexGrow:0 at screen root
    assert.doesNotMatch(
      src,
      /<ScrollView\s+horizontal\s+showsHorizontalScrollIndicator=\{false\}\s+contentContainerStyle=\{styles\.filterRow\}\s*>\s*\{\(\['7d'/,
    );
    assert.match(src, /styles\.main/);
    assert.match(src, /flex:\s*1,\s*gap:\s*10,\s*minHeight:\s*0/);
  });

  it('splits overview into mastery vs period performance blocks', () => {
    // Lot 12D V2: knowledge block then performances (maquettes 05+).
    const src = read('app/openings/stats.tsx');
    assert.match(src, /openings\.statsKnowledgeTitle/);
    assert.match(src, /openings\.statsPerformancesTitle/);
    assert.match(src, /statsMetricLearning|statsMetricUnworked|statsMetricAcquired/);
    assert.match(src, /statsMetricFirstTry/);
    assert.doesNotMatch(src, /statsWhatToWorkNow|stats-what-to-work/);
    assert.match(src, /stats-link-review|hubReviewCta/);
  });


  it('preserves PR07 entry points and avoids daily-review card', () => {
    const src = read('app/openings/stats.tsx');
    assert.doesNotMatch(src, /Révision du jour|Daily review/i);
    assert.match(read('app/openings/index.tsx'), /openings-hub-stats/);
    assert.match(read('app/records.tsx'), /openings\/stats\?from=records/);
  });

  it('i18n FR/EN keys for new sections exist', () => {
    const msg = read('lib/i18n/messages.ts');
    for (const key of [
      'statsNavSection',
      'statsPeriodSection',
      'statsRepertoireSection',
      'statsKnowledgeTitle',
      'statsPerformancesTitle',
      'statsRefreshing',
      'statsAllFolders',
      'statsTagsLabel',
    ]) {
      assert.match(msg, new RegExp(`openings\\.${key}`));
    }
    assert.match(msg, /État de mes connaissances/);
    assert.match(msg, /My knowledge state/);
    assert.match(msg, /Mes performances/);
    assert.match(msg, /My performances/);
    assert.match(msg, /Mise à jour/);
    assert.match(msg, /Updating/);
  });
});
