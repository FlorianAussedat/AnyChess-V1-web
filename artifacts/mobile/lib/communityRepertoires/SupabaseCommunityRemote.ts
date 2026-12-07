/**
 * Lot 11 — authenticated Supabase REST adapter for community repertoires.
 * Meta-only catalog listing; full content fetched only on detail/download.
 */
import {
  resolveSupabaseAnonKey,
  resolveSupabaseUrl,
} from '../cloud/supabaseConfig.ts';
import type {
  CommunityCatalogPage,
  CommunityCatalogQuery,
  CommunityCatalogState,
  CommunityPublication,
  CommunityPublicationContent,
  CommunityPublicationMeta,
  CommunityRemote,
  CommunitySide,
  CommunityLanguage,
} from './types.ts';
import { CommunityRemoteError } from './types.ts';

export type CommunityAuthHandle = {
  token: () => string | null;
  refreshSession?: () => Promise<boolean>;
};

const META_COLUMNS =
  'id,author_id,created_at,updated_at,published_at,withdrawn_at,title,description,public_author_name,side,language,version,download_count,line_count,file_count,sheet_count,has_pgn_comments,has_folder_sheets,comment_coverage,content_sha256,byte_size';

function headers(accessToken: string): Record<string, string> {
  const anon = resolveSupabaseAnonKey() ?? '';
  return {
    apikey: anon,
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };
}

function mapMeta(row: Record<string, unknown>): CommunityPublicationMeta {
  return {
    id: String(row.id),
    authorId: String(row.author_id),
    createdAtIso: String(row.created_at),
    updatedAtIso: String(row.updated_at),
    publishedAtIso: row.published_at ? String(row.published_at) : null,
    withdrawnAtIso: row.withdrawn_at ? String(row.withdrawn_at) : null,
    title: String(row.title ?? ''),
    description: String(row.description ?? ''),
    publicAuthorName: String(row.public_author_name ?? ''),
    side: (row.side === 'black' ? 'black' : 'white') as CommunitySide,
    language: (row.language === 'en' ? 'en' : 'fr') as CommunityLanguage,
    version: Number(row.version) || 1,
    downloadCount: Number(row.download_count) || 0,
    lineCount: Number(row.line_count) || 0,
    fileCount: Number(row.file_count) || 0,
    sheetCount: Number(row.sheet_count) || 0,
    hasPgnComments: Boolean(row.has_pgn_comments),
    hasFolderSheets: Boolean(row.has_folder_sheets),
    commentCoverage:
      typeof row.comment_coverage === 'number' ? row.comment_coverage : undefined,
    contentSha256: String(row.content_sha256 ?? ''),
    byteSize: Number(row.byte_size) || 0,
  };
}

function classifyHttpError(status: number, body: string): CommunityRemoteError {
  if (status === 401 || status === 403) {
    return new CommunityRemoteError('not-signed-in', body);
  }
  if (status === 404) {
    return new CommunityRemoteError('not-found', body);
  }
  // PostgREST / Postgres: undefined table or function → migration not applied.
  if (
    status === 404 ||
    /relation .* does not exist|Could not find the table|PGRST205|PGRST202|function .* does not exist/i.test(
      body,
    )
  ) {
    return new CommunityRemoteError('migration-unavailable', body);
  }
  if (status === 0 || status >= 500) {
    return new CommunityRemoteError('server-error', body);
  }
  if (status === 400 || status === 409 || status === 422) {
    return new CommunityRemoteError('validation', body);
  }
  return new CommunityRemoteError('server-error', body);
}

function orderFor(sort: CommunityCatalogQuery['sort']): string {
  if (sort === 'newest') return 'published_at.desc';
  if (sort === 'updated') return 'updated_at.desc';
  return 'download_count.desc,published_at.desc';
}

export class SupabaseCommunityRemote implements CommunityRemote {
  private readonly auth: CommunityAuthHandle;

  constructor(auth: CommunityAuthHandle) {
    this.auth = auth;
  }

  private requireConfig(): { url: string; token: string } {
    const url = resolveSupabaseUrl();
    if (!url || !resolveSupabaseAnonKey()) {
      throw new CommunityRemoteError('unconfigured');
    }
    const token = this.auth.token()?.trim() || null;
    if (!token) throw new CommunityRemoteError('not-signed-in');
    return { url: url.replace(/\/$/, ''), token };
  }

  private async authorizedFetch(
    pathAndQuery: string,
    init: RequestInit,
    retried = false,
  ): Promise<Response> {
    const { url, token } = this.requireConfig();
    let response: Response;
    try {
      response = await fetch(`${url}${pathAndQuery}`, {
        ...init,
        headers: {
          ...headers(token),
          ...(init.headers as Record<string, string> | undefined),
        },
      });
    } catch (e) {
      throw new CommunityRemoteError(
        'offline',
        e instanceof Error ? e.message : String(e),
      );
    }
    if (
      response.status === 401 &&
      !retried &&
      this.auth.refreshSession &&
      (await this.auth.refreshSession())
    ) {
      return this.authorizedFetch(pathAndQuery, init, true);
    }
    return response;
  }

  async loadCatalog(query: CommunityCatalogQuery): Promise<CommunityCatalogState> {
    try {
      this.requireConfig();
    } catch (e) {
      if (e instanceof CommunityRemoteError) {
        if (e.code === 'unconfigured') return { kind: 'unconfigured' };
        if (e.code === 'not-signed-in') return { kind: 'not-signed-in' };
      }
      return { kind: 'server-error', detail: String(e) };
    }
    try {
      const page = await this.listCatalog(query);
      if (page.total === 0 || page.items.length === 0) {
        return { kind: 'empty', page };
      }
      return { kind: 'ok', page };
    } catch (e) {
      if (e instanceof CommunityRemoteError) {
        if (e.code === 'migration-unavailable') {
          return { kind: 'migration-unavailable', detail: e.message };
        }
        if (e.code === 'offline') return { kind: 'offline', detail: e.message };
        if (e.code === 'not-signed-in') return { kind: 'not-signed-in' };
        if (e.code === 'unconfigured') return { kind: 'unconfigured' };
        return { kind: 'server-error', detail: e.message };
      }
      return { kind: 'server-error', detail: String(e) };
    }
  }

  async listCatalog(query: CommunityCatalogQuery): Promise<CommunityCatalogPage> {
    const offset = Math.max(0, query.offset ?? 0);
    const limit = Math.min(50, Math.max(1, query.limit ?? 20));
    const params = new URLSearchParams();
    params.set('select', META_COLUMNS);
    params.set('order', orderFor(query.sort ?? 'popular'));
    params.set('limit', String(limit));
    params.set('offset', String(offset));
    if (query.side && query.side !== 'all') {
      params.set('side', `eq.${query.side}`);
    }
    if (query.language && query.language !== 'all') {
      params.set('language', `eq.${query.language}`);
    }
    const search = query.search?.trim();
    if (search) {
      const escaped = search.replace(/[%_,]/g, '');
      params.set(
        'or',
        `(title.ilike.*${escaped}*,description.ilike.*${escaped}*,public_author_name.ilike.*${escaped}*)`,
      );
    }

    const response = await this.authorizedFetch(
      `/rest/v1/community_publication_catalog?${params.toString()}`,
      {
        method: 'GET',
        headers: {
          Prefer: 'count=exact',
          Range: `${offset}-${offset + limit - 1}`,
        },
      },
    );
    const body = await response.text();
    if (!response.ok && response.status !== 206) {
      // Fallback: table missing → try classifying; also handle view missing.
      if (
        response.status === 404 ||
        /does not exist|PGRST205/i.test(body)
      ) {
        throw new CommunityRemoteError('migration-unavailable', body);
      }
      throw classifyHttpError(response.status, body);
    }
    let rows: unknown;
    try {
      rows = JSON.parse(body);
    } catch {
      throw new CommunityRemoteError('server-error', 'invalid_json');
    }
    if (!Array.isArray(rows)) {
      throw new CommunityRemoteError('server-error', 'invalid_response');
    }
    const contentRange = response.headers.get('content-range');
    let total = rows.length;
    if (contentRange) {
      const m = /\/(\d+|\*)/.exec(contentRange);
      if (m && m[1] && m[1] !== '*') total = Number(m[1]);
    }
    const items = rows.map((row) => mapMeta(row as Record<string, unknown>));
    return {
      items,
      total,
      offset,
      limit,
      hasMore: offset + items.length < total,
    };
  }

  async getPublicationMeta(id: string): Promise<CommunityPublicationMeta | null> {
    const response = await this.authorizedFetch(
      `/rest/v1/community_publications?id=eq.${encodeURIComponent(id)}&select=${META_COLUMNS}`,
      { method: 'GET' },
    );
    const body = await response.text();
    if (!response.ok) {
      if (/does not exist|PGRST205/i.test(body)) {
        throw new CommunityRemoteError('migration-unavailable', body);
      }
      throw classifyHttpError(response.status, body);
    }
    const rows = JSON.parse(body) as Record<string, unknown>[];
    if (!Array.isArray(rows) || rows.length === 0) return null;
    return mapMeta(rows[0]!);
  }

  async getPublication(id: string): Promise<CommunityPublication | null> {
    const response = await this.authorizedFetch(
      `/rest/v1/community_publications?id=eq.${encodeURIComponent(id)}&select=${META_COLUMNS},content,rights_attested_at`,
      { method: 'GET' },
    );
    const body = await response.text();
    if (!response.ok) {
      if (/does not exist|PGRST205/i.test(body)) {
        throw new CommunityRemoteError('migration-unavailable', body);
      }
      throw classifyHttpError(response.status, body);
    }
    const rows = JSON.parse(body) as Record<string, unknown>[];
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const row = rows[0]!;
    const meta = mapMeta(row);
    if (meta.withdrawnAtIso) return null;
    return {
      ...meta,
      content: row.content as CommunityPublicationContent,
      rightsAttestedAtIso: String(row.rights_attested_at ?? meta.publishedAtIso ?? ''),
    };
  }

  async listMine(authorId: string): Promise<CommunityPublicationMeta[]> {
    const response = await this.authorizedFetch(
      `/rest/v1/community_publications?author_id=eq.${encodeURIComponent(authorId)}&select=${META_COLUMNS}&order=updated_at.desc`,
      { method: 'GET' },
    );
    const body = await response.text();
    if (!response.ok) {
      if (/does not exist|PGRST205/i.test(body)) {
        throw new CommunityRemoteError('migration-unavailable', body);
      }
      throw classifyHttpError(response.status, body);
    }
    const rows = JSON.parse(body) as Record<string, unknown>[];
    return rows.map(mapMeta);
  }

  async publish(
    authorId: string,
    input: Omit<CommunityPublication, 'id' | 'authorId' | 'downloadCount'> & {
      id?: string;
    },
  ): Promise<CommunityPublicationMeta> {
    if (input.id) {
      // Update existing: bump version, replace content. download_count protected by trigger.
      const existing = await this.getPublication(input.id);
      if (!existing || existing.authorId !== authorId) {
        throw new CommunityRemoteError('forbidden', 'publication_not_owned');
      }
      const patch = {
        title: input.title,
        description: input.description,
        public_author_name: input.publicAuthorName,
        side: input.side,
        language: input.language,
        version: existing.version + 1,
        line_count: input.lineCount,
        file_count: input.fileCount,
        sheet_count: input.sheetCount,
        has_pgn_comments: input.hasPgnComments,
        has_folder_sheets: input.hasFolderSheets,
        comment_coverage: input.commentCoverage ?? null,
        content_sha256: input.contentSha256,
        byte_size: input.byteSize,
        content: input.content,
        rights_attested_at: input.rightsAttestedAtIso,
        updated_at: new Date().toISOString(),
        published_at: existing.publishedAtIso ?? new Date().toISOString(),
        withdrawn_at: null,
      };
      const response = await this.authorizedFetch(
        `/rest/v1/community_publications?id=eq.${encodeURIComponent(input.id)}&author_id=eq.${encodeURIComponent(authorId)}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(patch),
        },
      );
      const body = await response.text();
      if (!response.ok) throw classifyHttpError(response.status, body);
      const rows = JSON.parse(body) as Record<string, unknown>[];
      if (!rows[0]) throw new CommunityRemoteError('server-error', 'empty_update');
      return mapMeta(rows[0]);
    }

    const insert = {
      author_id: authorId,
      title: input.title,
      description: input.description,
      public_author_name: input.publicAuthorName,
      side: input.side,
      language: input.language,
      version: 1,
      download_count: 0,
      report_count: 0,
      line_count: input.lineCount,
      file_count: input.fileCount,
      sheet_count: input.sheetCount,
      has_pgn_comments: input.hasPgnComments,
      has_folder_sheets: input.hasFolderSheets,
      comment_coverage: input.commentCoverage ?? null,
      content_sha256: input.contentSha256,
      byte_size: input.byteSize,
      content: input.content,
      rights_attested_at: input.rightsAttestedAtIso,
      published_at: input.publishedAtIso ?? new Date().toISOString(),
      withdrawn_at: null,
    };
    const response = await this.authorizedFetch(`/rest/v1/community_publications`, {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(insert),
    });
    const body = await response.text();
    if (!response.ok) {
      if (/does not exist|PGRST205/i.test(body)) {
        throw new CommunityRemoteError('migration-unavailable', body);
      }
      throw classifyHttpError(response.status, body);
    }
    const rows = JSON.parse(body) as Record<string, unknown>[];
    if (!rows[0]) throw new CommunityRemoteError('server-error', 'empty_insert');
    return mapMeta(rows[0]);
  }

  async withdraw(authorId: string, publicationId: string): Promise<void> {
    const response = await this.authorizedFetch(
      `/rest/v1/community_publications?id=eq.${encodeURIComponent(publicationId)}&author_id=eq.${encodeURIComponent(authorId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          withdrawn_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }),
      },
    );
    const body = await response.text();
    if (!response.ok) throw classifyHttpError(response.status, body);
  }

  async recordDownload(
    _userId: string,
    publicationId: string,
    publicationVersion: number,
  ): Promise<{ counted: boolean; downloadCount: number }> {
    // Auth identity comes from JWT inside SECURITY DEFINER RPC — never trust _userId alone.
    const response = await this.authorizedFetch(
      `/rest/v1/rpc/record_community_download`,
      {
        method: 'POST',
        body: JSON.stringify({
          p_publication_id: publicationId,
          p_publication_version: publicationVersion,
        }),
      },
    );
    const body = await response.text();
    if (!response.ok) {
      if (/does not exist|PGRST202|PGRST205/i.test(body)) {
        throw new CommunityRemoteError('migration-unavailable', body);
      }
      throw classifyHttpError(response.status, body);
    }
    const json = JSON.parse(body) as {
      ok?: boolean;
      counted?: boolean;
      download_count?: number;
    };
    return {
      counted: Boolean(json.counted),
      downloadCount: Number(json.download_count) || 0,
    };
  }

  async reportPublication(
    _reporterId: string,
    publicationId: string,
    reason: string,
  ): Promise<void> {
    const response = await this.authorizedFetch(
      `/rest/v1/rpc/report_community_publication`,
      {
        method: 'POST',
        body: JSON.stringify({
          p_publication_id: publicationId,
          p_reason: reason,
        }),
      },
    );
    const body = await response.text();
    if (!response.ok) {
      if (/does not exist|PGRST202|PGRST205/i.test(body)) {
        throw new CommunityRemoteError('migration-unavailable', body);
      }
      throw classifyHttpError(response.status, body);
    }
  }
}
