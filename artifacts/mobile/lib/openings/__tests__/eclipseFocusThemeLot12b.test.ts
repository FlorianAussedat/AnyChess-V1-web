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
    assert.equal(EclipseFocusTokens.color.background, '#1C3045');
    assert.equal(EclipseFocusTokens.color.card, '#2A425B');
    assert.equal(EclipseFocusTokens.color.surfaceElevated, '#243B51');
    assert.equal(EclipseFocusTokens.color.border, '#405A72');
    assert.equal(EclipseFocusTokens.color.primary, '#E4B360');
    assert.equal(EclipseFocusTokens.color.foreground, '#F4F6F9');
    assert.equal(EclipseFocusTokens.color.mutedForeground, '#B7CADC');
    assert.equal(EclipseFocusTokens.color.masteryAcquired, '#55BA97');
    assert.equal(EclipseFocusTokens.color.masteryLearning, '#7DADE0');
    assert.equal(EclipseFocusTokens.color.masteryFragile, '#E58D80');
    assert.equal(EclipseFocusTokens.color.masteryNeutral, '#95A4B5');
    assert.equal(EclipseFocusTokens.color.primaryForeground, '#1C3045');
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

  it('hub uses gold review CTA + secondary grid (Lot 13C ter)', () => {
    const hub = readFileSync(join(root, 'app/openings/index.tsx'), 'utf8');
    assert.match(hub, /openings-hub-grid/);
    assert.match(hub, /openings-hub-review/);
    assert.match(hub, /accent="primary"/);
    assert.match(hub, /hubReviewCta/);
    assert.doesNotMatch(hub, /openings-hub-training/);
    assert.doesNotMatch(hub, /openings-hub-summary/);
    assert.match(hub, /EclipseMenuTile/);
  });

  it('legacy training route redirects to review (Lot 13C ter)', () => {
    const training = readFileSync(join(root, 'app/openings/training.tsx'), 'utf8');
    assert.match(training, /openings-training-redirect/);
    assert.match(training, /\/openings\/review/);
    assert.doesNotMatch(training, /openings-training-programme-card/);
  });
});

