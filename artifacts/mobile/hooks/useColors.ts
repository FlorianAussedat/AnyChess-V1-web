import colors from '@/constants/colors';
import { useEclipseFocusTheme } from '@/contexts/EclipseFocusTheme';

/** Semantic color bag returned by `useColors` (historical + optional Éclipse keys). */
export type AppColors = {
  text: string;
  tint: string;
  background: string;
  foreground: string;
  card: string;
  cardForeground: string;
  primary: string;
  primaryForeground: string;
  secondary: string;
  secondaryForeground: string;
  muted: string;
  mutedForeground: string;
  accent: string;
  accentForeground: string;
  destructive: string;
  destructiveForeground: string;
  border: string;
  input: string;
  radius: number;
  surfaceElevated?: string;
  masteryAcquired?: string;
  masteryLearning?: string;
  masteryFragile?: string;
  masteryNeutral?: string;
  resultPerfect?: string;
  resultCorrected?: string;
  resultAssisted?: string;
  resultReveal?: string;
};

/**
 * Returns AnyChess color tokens.
 *
 * The product is dark-only: system light/dark scheme is ignored for palette
 * selection so appearance stays consistent. Inside the openings stack, Lot 12B
 * Éclipse Focus overrides the semantic palette without touching other modes.
 */
export function useColors(): AppColors {
  const eclipse = useEclipseFocusTheme();
  const { palette, radius } = colors;
  if (eclipse?.active) {
    return { ...eclipse.colors, radius: eclipse.tokens.radius.control };
  }
  return { ...palette, radius };
}
