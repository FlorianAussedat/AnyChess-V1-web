import { LIBRARY_SIZES, type LibrarySize } from './constants.ts';

/**
 * Exact matrix sizes for a chip selection.
 * Never remaps 1000/10000/50000 to [0, 100] — silent substitution is forbidden.
 */
export function resolveExactMatrixSizes(selected: LibrarySize): number[] {
  if (!(LIBRARY_SIZES as readonly number[]).includes(selected)) {
    throw new Error(`unsupported_library_size:${selected}`);
  }
  return [selected];
}

/** Large volumes that require an explicit operator confirmation before launch. */
export function requiresLargeVolumeConfirm(size: LibrarySize): boolean {
  return size >= 1000;
}

export function isLibrarySize(n: number): n is LibrarySize {
  return (LIBRARY_SIZES as readonly number[]).includes(n);
}
