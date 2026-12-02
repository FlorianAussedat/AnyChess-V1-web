/** Identifies the latest repertoire request, including failures and teardown. */
export function openingTreeRequestGate() {
  let current = 0;
  return {
    start: () => ++current,
    current: () => current,
    isCurrent: (id: number) => current === id,
    invalidate: () => {
      current += 1;
    },
  };
}
