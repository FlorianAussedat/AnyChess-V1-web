import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { buildPublishContent } from './buildPublishContent.ts';
import type {
  CommunityPublicationMeta,
  CommunityRemote,
  PublishCommunityInput,
} from './types.ts';

const MAX_BYTES = 16 * 1024 * 1024;

export type PublishCommunityResult =
  | { ok: true; meta: CommunityPublicationMeta }
  | {
      ok: false;
      reason:
        | 'not-signed-in'
        | 'rights-required'
        | 'empty-scope'
        | 'too-large'
        | 'remote-unavailable'
        | 'error';
      detail?: string;
    };

export async function publishCommunityRepertoire(input: {
  authorId: string | null | undefined;
  remote: CommunityRemote | null | undefined;
  draft: PublishCommunityInput;
  storage?: KeyValueStorage;
}): Promise<PublishCommunityResult> {
  if (!input.authorId) return { ok: false, reason: 'not-signed-in' };
  if (!input.remote) return { ok: false, reason: 'remote-unavailable' };
  if (!input.draft.rightsAttested) return { ok: false, reason: 'rights-required' };
  if (!input.draft.folderIds.length) return { ok: false, reason: 'empty-scope' };

  const storage = input.storage ?? defaultKeyValueStorage;
  try {
    const built = await buildPublishContent({
      rootFolderId: input.draft.rootFolderId,
      folderIds: input.draft.folderIds,
      storage,
    });
    if (built.fileCount === 0 && built.sheetCount === 0) {
      return { ok: false, reason: 'empty-scope' };
    }
    if (built.byteSize > MAX_BYTES) {
      return { ok: false, reason: 'too-large', detail: String(built.byteSize) };
    }
    const now = new Date().toISOString();
    const meta = await input.remote.publish(input.authorId, {
      id: input.draft.publicationId,
      createdAtIso: now,
      updatedAtIso: now,
      publishedAtIso: now,
      withdrawnAtIso: null,
      title: input.draft.title.trim(),
      description: input.draft.description.trim(),
      publicAuthorName: input.draft.publicAuthorName.trim(),
      side: input.draft.side,
      language: input.draft.language,
      version: 1,
      lineCount: built.lineCount,
      fileCount: built.fileCount,
      sheetCount: built.sheetCount,
      hasPgnComments: built.hasPgnComments,
      hasFolderSheets: built.hasFolderSheets,
      commentCoverage: built.commentCoverage,
      contentSha256: built.contentSha256,
      byteSize: built.byteSize,
      content: built.content,
      rightsAttestedAtIso: now,
    });
    return { ok: true, meta };
  } catch (e) {
    return {
      ok: false,
      reason: 'error',
      detail: e instanceof Error ? e.message : String(e),
    };
  }
}

export async function withdrawCommunityPublication(input: {
  authorId: string | null | undefined;
  remote: CommunityRemote | null | undefined;
  publicationId: string;
}): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!input.authorId) return { ok: false, reason: 'not-signed-in' };
  if (!input.remote) return { ok: false, reason: 'remote-unavailable' };
  try {
    await input.remote.withdraw(input.authorId, input.publicationId);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      reason: e instanceof Error ? e.message : String(e),
    };
  }
}
