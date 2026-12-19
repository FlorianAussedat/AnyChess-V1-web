export type SqlitePreviewFileStat = {
  present: boolean;
  bytes: number | null;
  readable: boolean;
};

export type SqlitePreviewFs = {
  exists(name: string): Promise<boolean>;
  readText(name: string): Promise<string | null>;
  writeText(name: string, contents: string): Promise<void>;
  /** Removes only a sidecar this variant wrote. Never a database file. */
  removeSidecar(name: string): Promise<void>;
  stat(name: string): Promise<SqlitePreviewFileStat>;
};

export type SqlitePreviewMarkers = {
  spaceId: string;
  origin: string;
  owner: string;
  generation: string;
  schema: string;
};

export function parseMarker(raw: string | null): SqlitePreviewMarkers | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<SqlitePreviewMarkers>;
    if (
      typeof value.spaceId !== 'string' ||
      typeof value.origin !== 'string' ||
      typeof value.owner !== 'string' ||
      typeof value.generation !== 'string' ||
      typeof value.schema !== 'string'
    ) {
      return null;
    }
    return {
      spaceId: value.spaceId,
      origin: value.origin,
      owner: value.owner,
      generation: value.generation,
      schema: value.schema,
    };
  } catch {
    return null;
  }
}
