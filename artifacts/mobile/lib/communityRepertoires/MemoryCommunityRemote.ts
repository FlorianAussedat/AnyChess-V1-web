/**
 * In-memory community catalog for Lot 11 tests (≠ RLS).
 */
import type {
  CommunityCatalogPage,
  CommunityCatalogQuery,
  CommunityCatalogState,
  CommunityPublication,
  CommunityPublicationMeta,
  CommunityRemote,
} from './types.ts';

function metaOf(pub: CommunityPublication): CommunityPublicationMeta {
  const { content: _c, rightsAttestedAtIso: _r, ...meta } = pub;
  return meta;
}

function matchesQuery(meta: CommunityPublicationMeta, query: CommunityCatalogQuery): boolean {
  if (meta.withdrawnAtIso || !meta.publishedAtIso) return false;
  if (query.side && query.side !== 'all' && meta.side !== query.side) return false;
  if (query.language && query.language !== 'all' && meta.language !== query.language) {
    return false;
  }
  const search = query.search?.trim().toLowerCase();
  if (search) {
    const hay = `${meta.title} ${meta.description} ${meta.publicAuthorName}`.toLowerCase();
    if (!hay.includes(search)) return false;
  }
  return true;
}

function sortItems(
  items: CommunityPublicationMeta[],
  sort: CommunityCatalogQuery['sort'],
): CommunityPublicationMeta[] {
  const copy = [...items];
  if (sort === 'newest') {
    copy.sort((a, b) => (a.publishedAtIso! < b.publishedAtIso! ? 1 : -1));
  } else if (sort === 'updated') {
    copy.sort((a, b) => (a.updatedAtIso < b.updatedAtIso ? 1 : -1));
  } else {
    copy.sort((a, b) =>
      b.downloadCount !== a.downloadCount
        ? b.downloadCount - a.downloadCount
        : a.publishedAtIso! < b.publishedAtIso!
          ? 1
          : -1,
    );
  }
  return copy;
}

export class MemoryCommunityRemote implements CommunityRemote {
  private readonly pubs = new Map<string, CommunityPublication>();
  private readonly downloads = new Set<string>();
  private readonly reports: Array<{
    publicationId: string;
    reporterId: string;
    reason: string;
  }> = [];

  seed(pub: CommunityPublication): void {
    this.pubs.set(pub.id, structuredClone(pub));
  }

  async listCatalog(query: CommunityCatalogQuery): Promise<CommunityCatalogPage> {
    const offset = Math.max(0, query.offset ?? 0);
    const limit = Math.min(50, Math.max(1, query.limit ?? 20));
    const filtered = sortItems(
      [...this.pubs.values()].map(metaOf).filter((m) => matchesQuery(m, query)),
      query.sort ?? 'popular',
    );
    const items = filtered.slice(offset, offset + limit);
    return {
      items,
      total: filtered.length,
      offset,
      limit,
      hasMore: offset + items.length < filtered.length,
    };
  }

  async loadCatalog(query: CommunityCatalogQuery): Promise<CommunityCatalogState> {
    const page = await this.listCatalog(query);
    if (page.total === 0 || page.items.length === 0) return { kind: 'empty', page };
    return { kind: 'ok', page };
  }

  async getPublicationMeta(id: string): Promise<CommunityPublicationMeta | null> {
    const pub = await this.getPublication(id);
    return pub ? metaOf(pub) : null;
  }

  async getPublication(id: string): Promise<CommunityPublication | null> {
    const pub = this.pubs.get(id);
    if (!pub) return null;
    if (pub.withdrawnAtIso) return null;
    return structuredClone(pub);
  }

  async listMine(authorId: string): Promise<CommunityPublicationMeta[]> {
    return [...this.pubs.values()]
      .filter((p) => p.authorId === authorId)
      .map(metaOf)
      .sort((a, b) => (a.updatedAtIso < b.updatedAtIso ? 1 : -1));
  }

  async publish(
    authorId: string,
    input: Omit<CommunityPublication, 'id' | 'authorId' | 'downloadCount'> & {
      id?: string;
    },
  ): Promise<CommunityPublicationMeta> {
    const now = new Date().toISOString();
    if (input.id) {
      const existing = this.pubs.get(input.id);
      if (!existing || existing.authorId !== authorId) {
        throw new Error('publication_not_owned');
      }
      const next: CommunityPublication = {
        ...existing,
        ...input,
        id: existing.id,
        authorId,
        downloadCount: existing.downloadCount,
        version: existing.version + 1,
        updatedAtIso: now,
        publishedAtIso: existing.publishedAtIso ?? now,
        withdrawnAtIso: null,
      };
      this.pubs.set(next.id, next);
      return metaOf(next);
    }
    const id = `pub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const created: CommunityPublication = {
      ...input,
      id,
      authorId,
      downloadCount: 0,
      createdAtIso: input.createdAtIso ?? now,
      updatedAtIso: now,
      publishedAtIso: input.publishedAtIso ?? now,
      withdrawnAtIso: null,
    };
    this.pubs.set(id, created);
    return metaOf(created);
  }

  async withdraw(authorId: string, publicationId: string): Promise<void> {
    const existing = this.pubs.get(publicationId);
    if (!existing || existing.authorId !== authorId) {
      throw new Error('publication_not_owned');
    }
    existing.withdrawnAtIso = new Date().toISOString();
    existing.updatedAtIso = existing.withdrawnAtIso;
  }

  async recordDownload(
    userId: string,
    publicationId: string,
    publicationVersion: number,
  ): Promise<{ counted: boolean; downloadCount: number }> {
    const pub = this.pubs.get(publicationId);
    if (!pub || pub.withdrawnAtIso || !pub.publishedAtIso) {
      throw new Error('publication_unavailable');
    }
    if (pub.version !== publicationVersion) {
      throw new Error('publication version mismatch');
    }
    const key = `${publicationId}:${userId}:${publicationVersion}`;
    if (this.downloads.has(key)) {
      return { counted: false, downloadCount: pub.downloadCount };
    }
    this.downloads.add(key);
    pub.downloadCount += 1;
    return { counted: true, downloadCount: pub.downloadCount };
  }

  async reportPublication(
    reporterId: string,
    publicationId: string,
    reason: string,
  ): Promise<void> {
    if (!this.pubs.has(publicationId)) throw new Error('publication_missing');
    this.reports.push({ publicationId, reporterId, reason });
    const pub = this.pubs.get(publicationId)!;
    (pub as CommunityPublication & { reportCount?: number }).reportCount =
      ((pub as { reportCount?: number }).reportCount ?? 0) + 1;
  }
}
