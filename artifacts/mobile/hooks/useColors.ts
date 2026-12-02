import { createContext, useContext } from 'react';
import colors from '@/constants/colors';

type ColorOverrides = Partial<Record<keyof typeof colors.palette, string>>;

/** Optional palette for a single screen subtree. */
export const ColorsOverride = createContext<ColorOverrides | undefined>(
  undefined,
);

/**
 * Returns AnyChess color tokens.
 *
 * The default palette is dark and ignores the system scheme. Screens can opt
 * into a local override. `radius` remains available for
 * RN controls that historically read it from this hook.
 */
export function useColors() {
  const { palette, radius } = colors;
  return { ...palette, ...useContext(ColorsOverride), radius };
}
