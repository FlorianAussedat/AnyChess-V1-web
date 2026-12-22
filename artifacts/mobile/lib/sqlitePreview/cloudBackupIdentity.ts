/**
 * Future cloud backup identity for SQLite Essai.
 * A cloud copy is addressable only by both owner and space id.
 * Cloud backup and sync stay closed in this lot.
 */
export type SqlitePreviewCloudBackupIdentity = {
  owner: string;
  spaceId: string;
  generation: string;
};

export function sqlitePreviewCloudBackupIdentity(input: {
  owner: string;
  spaceId: string;
  generation: string;
}): SqlitePreviewCloudBackupIdentity {
  if (!input.owner || !input.spaceId || !input.generation) {
    throw new Error('sqlitepreview_cloud_identity_incomplete');
  }
  return {
    owner: input.owner,
    spaceId: input.spaceId,
    generation: input.generation,
  };
}

export function sqlitePreviewCloudBackupIdentityMatches(
  left: SqlitePreviewCloudBackupIdentity,
  right: SqlitePreviewCloudBackupIdentity,
): boolean {
  return left.owner === right.owner && left.spaceId === right.spaceId && left.generation === right.generation;
}
