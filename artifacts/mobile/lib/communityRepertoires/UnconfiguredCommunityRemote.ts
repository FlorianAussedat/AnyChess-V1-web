/**
 * Explicit unavailable remote when Supabase public env is missing.
 * Never silently falls back to a Memory catalog of fake publications.
 */
import type {
  CommunityCatalogPage,
  CommunityCatalogQuery,
  CommunityCatalogState,
  CommunityPublication,
  CommunityPublicationMeta,
  CommunityRemote,
} from './types.ts';
import { CommunityRemoteError } from './types.ts';

export class UnconfiguredCommunityRemote implements CommunityRemote {
  async loadCatalog(_query: CommunityCatalogQuery): Promise<CommunityCatalogState> {
    return { kind: 'unconfigured' };
  }

  async listCatalog(_query: CommunityCatalogQuery): Promise<CommunityCatalogPage> {
    throw new CommunityRemoteError('unconfigured');
  }

  async getPublication(_id: string): Promise<CommunityPublication | null> {
    throw new CommunityRemoteError('unconfigured');
  }

  async getPublicationMeta(_id: string): Promise<CommunityPublicationMeta | null> {
    throw new CommunityRemoteError('unconfigured');
  }

  async listMine(_authorId: string): Promise<CommunityPublicationMeta[]> {
    throw new CommunityRemoteError('unconfigured');
  }

  async publish(): Promise<CommunityPublicationMeta> {
    throw new CommunityRemoteError('unconfigured');
  }

  async withdraw(): Promise<void> {
    throw new CommunityRemoteError('unconfigured');
  }

  async recordDownload(): Promise<{ counted: boolean; downloadCount: number }> {
    throw new CommunityRemoteError('unconfigured');
  }

  async reportPublication(): Promise<void> {
    throw new CommunityRemoteError('unconfigured');
  }
}
