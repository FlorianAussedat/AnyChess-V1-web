/**
 * Lot 12B — scoped Éclipse Focus theme for the openings repertoire module.
 * Shared components keep the historical palette outside this provider.
 */
import React, { createContext, useContext, useMemo } from 'react';
import {
  EclipseFocusTokens,
  eclipseFocusUseColorsPalette,
} from '@/constants/eclipseFocusTokens';

export type EclipseFocusColors = typeof eclipseFocusUseColorsPalette;

type EclipseFocusThemeValue = {
  active: true;
  colors: EclipseFocusColors;
  tokens: typeof EclipseFocusTokens;
};

const EclipseFocusThemeContext = createContext<EclipseFocusThemeValue | null>(null);

export function EclipseFocusThemeProvider({ children }: { children: React.ReactNode }) {
  const value = useMemo<EclipseFocusThemeValue>(
    () => ({
      active: true,
      colors: eclipseFocusUseColorsPalette,
      tokens: EclipseFocusTokens,
    }),
    [],
  );
  return (
    <EclipseFocusThemeContext.Provider value={value}>
      {children}
    </EclipseFocusThemeContext.Provider>
  );
}

/** Non-null only under openings / Éclipse Focus. */
export function useEclipseFocusTheme(): EclipseFocusThemeValue | null {
  return useContext(EclipseFocusThemeContext);
}

export function useIsEclipseFocusActive(): boolean {
  return useContext(EclipseFocusThemeContext)?.active === true;
}
