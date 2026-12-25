/** Node stand-in for bundled mascot assets, which the profile screen loads after a choice. */
export function mascotImage(id: string | null | undefined): { uri: string } | null {
  return id ? { uri: `mascot:${id}` } : null;
}
