/**
 * Lot 11 — community opening repertoires (publish / discover / download).
 * Not a collaborative wiki. Personal stats/knowledge never enter publications.
 */

export type CommunitySide = 'white' | 'black';
export type CommunityLanguage = 'fr' | 'en';
export type CommunitySort = 'popular' | 'newest' | 'updated';

/** Sanitized folder node inside a publication (no system/private fields). */
export type CommunityFolderNode = {
  id: string;
  name: string;
  parentId: string | null;
  side: CommunitySide;
  sortIndex?: number;
};

export type CommunityFileNode = {
  id: string;
  folderId: string;
  filename: string;
  displayName?: string;
  pgnText: string;
  sortIndex?: number;
};

export type CommunitySheetNode = {
  folderId: string;
  /** Serialized FolderSheet without syncConflict / personal markers. */
  sheet: Record<string, unknown>;
};

/** Explicitly allowed publication payload — never mastery/stats/activation/games. */
export type CommunityPublicationContent = {
  version: 1;
  rootFolderId: string;
  folders: CommunityFolderNode[];
  files: CommunityFileNode[];
  sheets: CommunitySheetNode[];
};

export type CommunityPublicationMeta = {
  id: string;
  authorId: string;
  createdAtIso: string;
  updatedAtIso: string;
  publishedAtIso: string | null;
  withdrawnAtIso: string | null;
  title: string;
  description: string;
  publicAuthorName: string;
  side: CommunitySide;
  language: CommunityLanguage;
  version: number;
  downloadCount: number;
  lineCount: number;
  fileCount: number;
  sheetCount: number;
  hasPgnComments: boolean;
  hasFolderSheets: boolean;
  contentSha256: string;
  byteSize: number;
};

export type CommunityPublication = CommunityPublicationMeta & {
  content: CommunityPublicationContent;
  rightsAttestedAtIso: string;
};

export type CommunityCatalogQuery = {
  search?: string;
  side?: CommunitySide | 'all';
  language?: CommunityLanguage | 'all';
  sort?: CommunitySort;
  offset?: number;
  limit?: number;
};

export type CommunityCatalogPage = {
  items: CommunityPublicationMeta[];
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
};

/** Local record of a successful download (provenance for update banners). */
export type CommunityDownloadProvenance = {
  publicationId: string;
  downloadedVersion: number;
  downloadedAtIso: string;
  localRootFolderId: string;
  title: string;
  publicAuthorName: string;
};

export type PublishCommunityInput = {
  rootFolderId: string;
  /** Folder ids included (must include root and selected descendants). */
  folderIds: string[];
  title: string;
  description: string;
  publicAuthorName: string;
  side: CommunitySide;
  language: CommunityLanguage;
  rightsAttested: boolean;
  /** When updating an existing publication. */
  publicationId?: string;
};

export interface CommunityRemote {
  listCatalog(query: CommunityCatalogQuery): Promise<CommunityCatalogPage>;
  getPublication(id: string): Promise<CommunityPublication | null>;
  listMine(authorId: string): Promise<CommunityPublicationMeta[]>;
  publish(
    authorId: string,
    input: Omit<CommunityPublication, 'id' | 'authorId' | 'downloadCount'> & {
      id?: string;
    },
  ): Promise<CommunityPublicationMeta>;
  withdraw(authorId: string, publicationId: string): Promise<void>;
  recordDownload(
    userId: string,
    publicationId: string,
    publicationVersion: number,
  ): Promise<{ counted: boolean; downloadCount: number }>;
  reportPublication(
    reporterId: string,
    publicationId: string,
    reason: string,
  ): Promise<void>;
}
