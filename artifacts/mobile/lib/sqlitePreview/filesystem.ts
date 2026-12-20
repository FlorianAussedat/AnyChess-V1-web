export type SqlitePreviewPresence = 'present' | 'absent' | 'unknown';

export type SqlitePreviewFileStat = {
  present: boolean;
  bytes: number | null;
  readable: boolean;
  presence: SqlitePreviewPresence;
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

export type MarkerRead =
  | { state: 'absent' }
  | { state: 'empty' }
  | { state: 'invalid' }
  | { state: 'ok'; markers: SqlitePreviewMarkers };

export function presenceOf(stat: SqlitePreviewFileStat): SqlitePreviewPresence {
  if (!stat.readable || stat.presence === 'unknown') return 'unknown';
  if (stat.presence === 'present' || stat.presence === 'absent') return stat.presence;
  return stat.present ? 'present' : 'absent';
}

export function readMarker(raw: string | null): MarkerRead {
  if (raw == null) return { state: 'absent' };
  if (raw.trim() === '') return { state: 'empty' };
  try {
    const value = JSON.parse(raw) as Partial<SqlitePreviewMarkers>;
    if (
      typeof value.spaceId !== 'string' ||
      !value.spaceId ||
      typeof value.origin !== 'string' ||
      typeof value.owner !== 'string' ||
      typeof value.generation !== 'string' ||
      typeof value.schema !== 'string'
    ) {
      return { state: 'invalid' };
    }
    return {
      state: 'ok',
      markers: {
        spaceId: value.spaceId,
        origin: value.origin,
        owner: value.owner,
        generation: value.generation,
        schema: value.schema,
      },
    };
  } catch {
    return { state: 'invalid' };
  }
}

export function parseMarker(raw: string | null): SqlitePreviewMarkers | null {
  const read = readMarker(raw);
  return read.state === 'ok' ? read.markers : null;
}

export function markersEqual(left: SqlitePreviewMarkers, right: SqlitePreviewMarkers): boolean {
  return (
    left.spaceId === right.spaceId &&
    left.origin === right.origin &&
    left.owner === right.owner &&
    left.generation === right.generation &&
    left.schema === right.schema
  );
}
