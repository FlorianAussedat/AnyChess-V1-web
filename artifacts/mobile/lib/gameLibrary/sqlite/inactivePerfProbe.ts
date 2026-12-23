/** Storage Lab timing is retired. Product digests stay unchanged. */
export type RetiredPerfProbe = {
  span<T>(category: string, work: () => T | Promise<T>): Promise<T>;
  enter(category: string): void;
  leave(category: string): void;
};

export function getActivePerfProbe(): RetiredPerfProbe | null {
  return null;
}
