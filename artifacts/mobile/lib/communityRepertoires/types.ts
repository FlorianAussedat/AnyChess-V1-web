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
  /** Optional: share of PGN files that include comments (0–1). */
  commentCoverage?: number;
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

/**
 * Distinguishes catalog failure modes for the UI.
 * Never conflate empty catalog with offline / missing migration / server error.
 */
export type CommunityCatalogState =
  | { kind: 'ok'; page: CommunityCatalogPage }
  | { kind: 'empty'; page: CommunityCatalogPage }
  | { kind: 'not-signed-in' }
  | { kind: 'session-expired' }
  | { kind: 'unconfigured' }
  | { kind: 'migration-unavailable'; detail?: string }
  | { kind: 'offline'; detail?: string }
  | { kind: 'server-error'; detail?: string };

/** One successful import of selected publication items (never overwrites prior entries). */
export type CommunityDownloadEntry = {
  id: string;
  downloadedVersion: number;
  downloadedAtIso: string;
  localRootFolderId: string;
  /** True when the user deleted this local copy; entry kept for history. */
  localRootDeleted?: boolean;
  /** Publication content ids (folders/files/sheets) imported in this entry. */
  importedContentIds: string[];
  /** Fingerprints of imported files at download time (contentId → sha256). */
  itemFingerprints: Record<string, string>;
  contentSha256: string;
};

/**
 * Local provenance for update banners and partial updates.
 * Indexed by publicationId but keeps a history of download entries
 * so a later download never silently erases earlier copy references.
 */
export type CommunityDownloadProvenance = {
  publicationId: string;
  title: string;
  publicAuthorName: string;
  /** Highest remote version for which at least one item was imported. */
  latestDownloadedVersion: number;
  /** Union of fingerprints from all entries (contentId → latest fingerprint seen). */
  knownItemFingerprints: Record<string, string>;
  /** Chronological download history (oldest → newest). */
  entries: CommunityDownloadEntry[];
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

/** Diff status for a publication item vs previously downloaded copies. */
export type CommunityDiffKind =
  | 'new'
  | 'modified'
  | 'unchanged'
  | 'removed';

export type CommunityContentDiffItem = {
  contentId: string;
  kind: CommunityDiffKind;
  entity: 'folder' | 'file' | 'sheet';
  label: string;
  /** Present for files when still in the remote publication. */
  fileId?: string;
  folderId?: string;
  fingerprint?: string;
};

export type CommunityContentDiff = {
  publicationId: string;
  remoteVersion: number;
  localVersion: number | null;
  items: CommunityContentDiffItem[];
  hasPartialUpdate: boolean;
};

export type CommunityReportReason =
  | 'spam'
  | 'copyright'
  | 'offensive'
  | 'misleading'
  | 'other';

export interface CommunityRemote {
  /** Meta-only catalog page (no content jsonb). */
  listCatalog(query: CommunityCatalogQuery): Promise<CommunityCatalogPage>;
  /** Typed catalog load with distinct failure modes. */
  loadCatalog?(query: CommunityCatalogQuery): Promise<CommunityCatalogState>;
  getPublication(id: string): Promise<CommunityPublication | null>;
  /** Meta only — for banners / lists without pulling full content. */
  getPublicationMeta?(id: string): Promise<CommunityPublicationMeta | null>;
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

/** Client-side error codes for remote operations. */
export type CommunityRemoteErrorCode =
  | 'not-signed-in'
  | 'session-expired'
  | 'unconfigured'
  | 'migration-unavailable'
  | 'offline'
  | 'server-error'
  | 'forbidden'
  | 'not-found'
  | 'validation';

export class CommunityRemoteError extends Error {
  readonly code: CommunityRemoteErrorCode;

  constructor(code: CommunityRemoteErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'CommunityRemoteError';
    this.code = code;
  }
}
