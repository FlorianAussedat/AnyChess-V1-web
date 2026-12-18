/** Isolate Preview Node tests from a leftover CI Rehearsal workflow env. */
const KEYS = [
  'EXPO_PUBLIC_APP_CLIENT',
  'EXPO_PUBLIC_ANYCHESS_VARIANT',
  'ANYCHESS_VARIANT',
] as const;

const originals = new Map<string, string | undefined>(
  KEYS.map((key) => [key, process.env[key]]),
);

export function enterPreviewTestRuntime(): void {
  process.env.EXPO_PUBLIC_APP_CLIENT = 'preview';
  process.env.EXPO_PUBLIC_ANYCHESS_VARIANT = 'preview';
  process.env.ANYCHESS_VARIANT = 'preview';
}

export function restorePreviewTestRuntime(): void {
  for (const key of KEYS) {
    const previous = originals.get(key);
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
}
