/**
 * Lot 12B — Éclipse Focus theme isolation (openings-only palette).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import {
  EclipseFocusTokens,
  eclipseFocusUseColorsPalette,
} from '../../../constants/eclipseFocusTokens.ts';
import { DesignTokens } from '../../../constants/designTokens.ts';
import colors from '../../../constants/colors.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');

describe('Lot 12B Éclipse Focus tokens', () => {
  it('matches validated charte hex values', () => {
    assert.equal(EclipseFocusTokens.color.background, '#10141D');
    assert.equal(EclipseFocusTokens.color.card, '#1D2635');
    assert.equal(EclipseFocusTokens.color.surfaceElevated, '#28364A');
    assert.equal(EclipseFocusTokens.color.border, '#303B4C');
    assert.equal(EclipseFocusTokens.color.primary, '#DDA047');
    assert.equal(EclipseFocusTokens.color.foreground, '#F2F0EA');
    assert.equal(EclipseFocusTokens.color.mutedForeground, '#A7B4C7');
    assert.equal(EclipseFocusTokens.color.masteryAcquired, '#53BA90');
    assert.equal(EclipseFocusTokens.color.masteryLearning, '#79A7DC');
    assert.equal(EclipseFocusTokens.color.masteryFragile, '#E18579');
    assert.equal(EclipseFocusTokens.color.masteryNeutral, '#8995A5');
    assert.equal(EclipseFocusTokens.color.primaryForeground, '#10141D');
  });

  it('does not overwrite the global DesignTokens / colors palette', () => {
    assert.equal(DesignTokens.color.background, '#0B1728');
    assert.equal(DesignTokens.color.primary, '#F5A623');
    assert.equal(colors.palette.background, '#0B1728');
    assert.equal(colors.palette.primary, '#F5A623');
    assert.notEqual(DesignTokens.color.background, EclipseFocusTokens.color.background);
    assert.notEqual(DesignTokens.color.primary, EclipseFocusTokens.color.primary);
  });

  it('exposes a useColors-compatible semantic map', () => {
    for (const key of [
      'background',
      'foreground',
      'card',
      'primary',
      'primaryForeground',
      'mutedForeground',
      'border',
      'destructive',
    ] as const) {
      assert.equal(typeof eclipseFocusUseColorsPalette[key], 'string');
      assert.match(eclipseFocusUseColorsPalette[key], /^#[0-9A-Fa-f]{6}$/);
    }
  });

  it('wires EclipseFocusThemeProvider only in openings layout', () => {
    const layout = readFileSync(join(root, 'app/openings/_layout.tsx'), 'utf8');
    assert.match(layout, /EclipseFocusThemeProvider/);
    assert.match(layout, /openings-eclipse-root/);

    const home = readFileSync(join(root, 'app/index.tsx'), 'utf8');
    assert.doesNotMatch(home, /EclipseFocusThemeProvider/);
  });

  it('hub uses grid + amber training entry (composition C)', () => {
    const hub = readFileSync(join(root, 'app/openings/index.tsx'), 'utf8');
    assert.match(hub, /openings-hub-grid/);
    assert.match(hub, /openings-hub-training/);
    assert.match(hub, /accent="primary"/);
    assert.match(hub, /openings-hub-summary/);
    assert.match(hub, /EclipseMenuTile/);
  });

  it('training keeps programme counters as rows inside one card (Focus B)', () => {
    const training = readFileSync(join(root, 'app/openings/training.tsx'), 'utf8');
    assert.match(training, /openings-training-programme-card/);
    assert.match(training, /openings-training-counter-\$\{id\}/);
    assert.match(training, /statRow/);
    assert.match(training, /toReview/);
    assert.doesNotMatch(training, /styles\.statCard/);
  });
});
