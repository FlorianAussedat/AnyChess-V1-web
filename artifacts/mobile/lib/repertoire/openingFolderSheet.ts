/**
 * Pedagogical folder sheets (0.0.8 lot 02).
 *
 * Sidecar keyed by stable `RepertoireFolder.id` — survives rename/move.
 * Kept OUT of `anychess.repertoire.v2` so older clients rewriting repertoire
 * JSON cannot wipe sheet content. Never written into source PGNs.
 *
 * Blocks store markdown-lite text (paragraphs, lists, titles, **emphasis**).
 * Positions and references are optional attachments on a block.
 */
import { fingerprintComment, normalizeCommentText } from '../pgnComments/fingerprint.ts';

/** Catalog of optional pedagogical sections (user adds only what they need). */
export const FOLDER_SHEET_SECTION_KINDS = [
  'presentation',
  'objectives',
  'whitePlans',
  'blackPlans',
  'pawnStructures',
  'piecePlacement',
  'pawnBreaks',
  'tacticalThemes',
  'vigilance',
  'traps',
  'endgames',
  'keyPositions',
  'modelGames',
  'freeNotes',
  'custom',
] as const;

export type FolderSheetSectionKind = (typeof FOLDER_SHEET_SECTION_KINDS)[number];

export type FolderSheetSourceKind =
  | 'manual'
  | 'textImport'
  | 'fileImport'
  | 'pgnComment';

export type FolderSheetOrientation = 'white' | 'black';

/** Interactive pedagogical position attached to a block (survives source deletion). */
export type FolderSheetPosition = {
  fen: string;
  orientation: FolderSheetOrientation;
  /** Optional PGN snippet / move history leading to the position. */
  pgnSnippet?: string;
  /** Raw comment directives (%cal / %csl) snapshot. */
  annotationComment?: string;
  title?: string;
};

export type FolderSheetReferenceKind =
  | 'repertoirePgn'
  | 'gameLibrary'
  | 'externalUrl'
  | 'text';

/** Model game / citation — no automatic scraping in this lot. */
export type FolderSheetReference = {
  kind: FolderSheetReferenceKind;
  fileId?: string;
  fileName?: string;
  gameId?: string;
  gameTitle?: string;
  url?: string;
  citation?: string;
};

export type FolderSheetLink = {
  fileId?: string;
  /** Display cache only — identity is fileId. */
  fileName?: string;
  gameIndex?: number;
  nodeId?: string;
  slot?: 'before' | 'after' | 'start';
  sanPath?: string[];
  variantLabel?: string;
  ply?: number;
  /** True when the source file was known missing at last resolve. */
  sourceMissing?: boolean;
};

export type FolderSheetBlock = {
  id: string;
  /** Markdown-lite body. */
  text: string;
  fingerprint: string;
  source: FolderSheetSourceKind;
  sourceLabel?: string;
  link?: FolderSheetLink;
  position?: FolderSheetPosition;
  reference?: FolderSheetReference;
  createdAt: string;
  updatedAt: string;
};

export type FolderSheetSection = {
  id: string;
  kind: FolderSheetSectionKind;
  /** Required for `custom`. */
  title?: string;
  blockIds: string[];
};

export type FolderSheet = {
  folderId: string;
  sections: FolderSheetSection[];
  blocks: Record<string, FolderSheetBlock>;
  createdAt: string;
  updatedAt: string;
  /** Lot 10 — incompatible concurrent edit parked for explicit resolution. */
  syncConflict?: {
    id: string;
    /** Full alternate sheet snapshot (sections/blocks/FEN/refs). */
    alternate: {
      folderId: string;
      sections: FolderSheetSection[];
      blocks: Record<string, FolderSheetBlock>;
      createdAt: string;
      updatedAt: string;
    };
    unresolved: true;
    preservedAt: string;
  };
};

export type OpeningFolderSheetsSnapshot = {
  version: 1;
  sheets: Record<string, FolderSheet>;
  /** Tombstones as `folder:<folderId>`. */
  syncDeletedIds?: string[];
};

export function emptyOpeningFolderSheets(): OpeningFolderSheetsSnapshot {
  return { version: 1, sheets: {} };
}

export function folderSheetTombstone(folderId: string): string {
  return `folder:${folderId}`;
}

export function isFolderSheetSectionKind(value: unknown): value is FolderSheetSectionKind {
  return (
    typeof value === 'string' &&
    (FOLDER_SHEET_SECTION_KINDS as readonly string[]).includes(value)
  );
}

/** New sheets start with a single empty presentation section (no empty stack in view). */
export function defaultFolderSheetSections(stamp: string): FolderSheetSection[] {
  return [{ id: `sec_presentation_${stamp}`, kind: 'presentation', blockIds: [] }];
}

export function emptyFolderSheet(folderId: string, stamp = new Date().toISOString()): FolderSheet {
  const token = stamp.replace(/[^a-zA-Z0-9]/g, '').slice(-10) || 'new';
  return {
    folderId,
    sections: defaultFolderSheetSections(token),
    blocks: {},
    createdAt: stamp,
    updatedAt: stamp,
  };
}

function validatePosition(raw: unknown): FolderSheetPosition | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const row = raw as Record<string, unknown>;
  if (typeof row.fen !== 'string' || !row.fen.trim()) return undefined;
  const orientation: FolderSheetOrientation =
    row.orientation === 'black' ? 'black' : 'white';
  return {
    fen: row.fen.trim(),
    orientation,
    pgnSnippet:
      typeof row.pgnSnippet === 'string' && row.pgnSnippet.trim()
        ? row.pgnSnippet.trim()
        : undefined,
    annotationComment:
      typeof row.annotationComment === 'string' && row.annotationComment.trim()
        ? row.annotationComment.trim()
        : undefined,
    title:
      typeof row.title === 'string' && row.title.trim() ? row.title.trim() : undefined,
  };
}

function validateReference(raw: unknown): FolderSheetReference | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const row = raw as Record<string, unknown>;
  const kind =
    row.kind === 'repertoirePgn' ||
    row.kind === 'gameLibrary' ||
    row.kind === 'externalUrl' ||
    row.kind === 'text'
      ? row.kind
      : null;
  if (!kind) return undefined;
  return {
    kind,
    fileId: typeof row.fileId === 'string' && row.fileId ? row.fileId : undefined,
    fileName:
      typeof row.fileName === 'string' && row.fileName.trim()
        ? row.fileName.trim()
        : undefined,
    gameId: typeof row.gameId === 'string' && row.gameId ? row.gameId : undefined,
    gameTitle:
      typeof row.gameTitle === 'string' && row.gameTitle.trim()
        ? row.gameTitle.trim()
        : undefined,
    url: typeof row.url === 'string' && row.url.trim() ? row.url.trim() : undefined,
    citation:
      typeof row.citation === 'string' && row.citation.trim()
        ? row.citation.trim()
        : undefined,
  };
}

function validateLink(raw: unknown): FolderSheetLink | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const row = raw as Record<string, unknown>;
  const link: FolderSheetLink = {};
  if (typeof row.fileId === 'string' && row.fileId) link.fileId = row.fileId;
  if (typeof row.fileName === 'string' && row.fileName.trim()) {
    link.fileName = row.fileName.trim();
  }
  if (typeof row.gameIndex === 'number' && Number.isFinite(row.gameIndex)) {
    link.gameIndex = Math.max(0, Math.floor(row.gameIndex));
  }
  if (typeof row.nodeId === 'string' && row.nodeId) link.nodeId = row.nodeId;
  if (row.slot === 'before' || row.slot === 'after' || row.slot === 'start') {
    link.slot = row.slot;
  }
  if (Array.isArray(row.sanPath)) {
    const sans = row.sanPath.filter((s): s is string => typeof s === 'string' && s.length > 0);
    if (sans.length) link.sanPath = sans;
  }
  if (typeof row.variantLabel === 'string' && row.variantLabel.trim()) {
    link.variantLabel = row.variantLabel.trim();
  }
  if (typeof row.ply === 'number' && Number.isFinite(row.ply)) {
    link.ply = Math.max(0, Math.floor(row.ply));
  }
  if (row.sourceMissing === true) link.sourceMissing = true;
  return Object.keys(link).length ? link : undefined;
}

function validateBlock(id: string, raw: unknown): FolderSheetBlock | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.text !== 'string') return null;
  if (typeof row.createdAt !== 'string' || typeof row.updatedAt !== 'string') return null;
  const source =
    row.source === 'manual' ||
    row.source === 'textImport' ||
    row.source === 'fileImport' ||
    row.source === 'pgnComment'
      ? row.source
      : 'manual';
  const fingerprint =
    typeof row.fingerprint === 'string' && row.fingerprint
      ? row.fingerprint
      : fingerprintComment(row.text);
  return {
    id,
    text: row.text,
    fingerprint,
    source,
    sourceLabel:
      typeof row.sourceLabel === 'string' && row.sourceLabel.trim()
        ? row.sourceLabel.trim()
        : undefined,
    link: validateLink(row.link),
    position: validatePosition(row.position),
    reference: validateReference(row.reference),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function validateSection(raw: unknown): FolderSheetSection | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.id !== 'string' || !row.id) return null;
  if (!isFolderSheetSectionKind(row.kind)) return null;
  const blockIds = Array.isArray(row.blockIds)
    ? row.blockIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : [];
  const title =
    typeof row.title === 'string' && row.title.trim() ? row.title.trim() : undefined;
  return {
    id: row.id,
    kind: row.kind,
    ...(row.kind === 'custom' ? { title: title ?? '' } : title ? { title } : {}),
    blockIds,
  };
}

export function validateOpeningFolderSheets(raw: unknown): OpeningFolderSheetsSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (row.version !== 1) return null;
  if (!row.sheets || typeof row.sheets !== 'object' || Array.isArray(row.sheets)) return null;
  const sheets: Record<string, FolderSheet> = {};
  for (const [folderId, value] of Object.entries(row.sheets as Record<string, unknown>)) {
    if (!folderId || !value || typeof value !== 'object' || Array.isArray(value)) continue;
    const sheet = value as Record<string, unknown>;
    if (typeof sheet.folderId !== 'string' || sheet.folderId !== folderId) continue;
    if (typeof sheet.createdAt !== 'string' || typeof sheet.updatedAt !== 'string') continue;
    if (!Array.isArray(sheet.sections)) continue;
    if (!sheet.blocks || typeof sheet.blocks !== 'object' || Array.isArray(sheet.blocks)) continue;
    const blocks: Record<string, FolderSheetBlock> = {};
    for (const [blockId, blockRaw] of Object.entries(sheet.blocks as Record<string, unknown>)) {
      const block = validateBlock(blockId, blockRaw);
      if (block) blocks[blockId] = block;
    }
    const sections: FolderSheetSection[] = [];
    for (const secRaw of sheet.sections) {
      const sec = validateSection(secRaw);
      if (!sec) continue;
      sec.blockIds = sec.blockIds.filter((id) => Boolean(blocks[id]));
      sections.push(sec);
    }
    let preservedConflict: FolderSheet['syncConflict'];
    if (
      sheet.syncConflict &&
      typeof sheet.syncConflict === 'object' &&
      !Array.isArray(sheet.syncConflict)
    ) {
      const conflict = sheet.syncConflict as Record<string, unknown>;
      const alternateRaw = conflict.alternate;
      if (
        conflict.unresolved === true &&
        alternateRaw &&
        typeof alternateRaw === 'object' &&
        !Array.isArray(alternateRaw)
      ) {
        const alt = alternateRaw as Record<string, unknown>;
        const altBlocks: Record<string, FolderSheetBlock> = {};
        if (alt.blocks && typeof alt.blocks === 'object' && !Array.isArray(alt.blocks)) {
          for (const [blockId, blockRaw] of Object.entries(
            alt.blocks as Record<string, unknown>,
          )) {
            const block = validateBlock(blockId, blockRaw);
            if (block) altBlocks[blockId] = block;
          }
        }
        const altSections: FolderSheetSection[] = [];
        if (Array.isArray(alt.sections)) {
          for (const secRaw of alt.sections) {
            const sec = validateSection(secRaw);
            if (!sec) continue;
            sec.blockIds = sec.blockIds.filter((id) => Boolean(altBlocks[id]));
            altSections.push(sec);
          }
        }
        if (
          typeof alt.folderId === 'string' &&
          typeof alt.createdAt === 'string' &&
          typeof alt.updatedAt === 'string'
        ) {
          preservedConflict = {
            id: typeof conflict.id === 'string' ? conflict.id : `sheet-${folderId}`,
            alternate: {
              folderId: alt.folderId,
              sections: altSections,
              blocks: altBlocks,
              createdAt: alt.createdAt,
              updatedAt: alt.updatedAt,
            },
            unresolved: true,
            preservedAt:
              typeof conflict.preservedAt === 'string'
                ? conflict.preservedAt
                : sheet.updatedAt,
          };
        }
      }
    }
    sheets[folderId] = {
      folderId,
      sections,
      blocks,
      createdAt: sheet.createdAt,
      updatedAt: sheet.updatedAt,
      ...(preservedConflict ? { syncConflict: preservedConflict } : {}),
    };
  }
  const deleted = Array.isArray(row.syncDeletedIds)
    ? row.syncDeletedIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : undefined;
  return deleted?.length
    ? { version: 1, sheets, syncDeletedIds: deleted }
    : { version: 1, sheets };
}

export function pruneFolderSheet(
  sheet: FolderSheet,
): { sheet: FolderSheet; changed: boolean } {
  const referenced = new Set<string>();
  let changed = false;
  const sections = sheet.sections.map((sec) => {
    const nextIds = sec.blockIds.filter((id) => {
      if (!sheet.blocks[id]) {
        changed = true;
        return false;
      }
      referenced.add(id);
      return true;
    });
    if (nextIds.length !== sec.blockIds.length) changed = true;
    return nextIds === sec.blockIds ? sec : { ...sec, blockIds: nextIds };
  });
  const blocks: Record<string, FolderSheetBlock> = {};
  for (const [id, block] of Object.entries(sheet.blocks)) {
    if (referenced.has(id)) blocks[id] = block;
    else changed = true;
  }
  return { sheet: changed ? { ...sheet, sections, blocks } : sheet, changed };
}

export function blockHasVisibleContent(block: FolderSheetBlock): boolean {
  return (
    normalizeCommentText(block.text).length > 0 ||
    Boolean(block.position?.fen) ||
    Boolean(block.reference)
  );
}

export function sectionHasVisibleContent(
  sheet: FolderSheet,
  section: FolderSheetSection,
): boolean {
  return section.blockIds.some((id) => {
    const block = sheet.blocks[id];
    return block ? blockHasVisibleContent(block) : false;
  });
}

/** Sections with content only — never render empty stacks in read mode. */
export function visibleFolderSheetSections(sheet: FolderSheet): FolderSheetSection[] {
  return sheet.sections.filter((sec) => sectionHasVisibleContent(sheet, sec));
}

export function sheetHasContent(sheet: FolderSheet | null | undefined): boolean {
  if (!sheet) return false;
  return visibleFolderSheetSections(sheet).length > 0;
}

export function sheetBlockCount(sheet: FolderSheet | null | undefined): number {
  if (!sheet) return 0;
  return Object.values(sheet.blocks).filter(blockHasVisibleContent).length;
}

/** Compact preview lines for the folder header (max N non-empty blocks). */
export function folderSheetPreviewLines(
  sheet: FolderSheet,
  maxBlocks = 2,
): { sectionKind: FolderSheetSectionKind; sectionTitle?: string; text: string }[] {
  const out: { sectionKind: FolderSheetSectionKind; sectionTitle?: string; text: string }[] =
    [];
  for (const section of visibleFolderSheetSections(sheet)) {
    for (const id of section.blockIds) {
      const block = sheet.blocks[id];
      if (!block || !blockHasVisibleContent(block)) continue;
      const text =
        normalizeCommentText(block.text) ||
        block.position?.title ||
        block.position?.fen ||
        block.reference?.citation ||
        block.reference?.url ||
        '';
      if (!text) continue;
      out.push({
        sectionKind: section.kind,
        sectionTitle: section.title,
        text: text.length > 160 ? `${text.slice(0, 157)}…` : text,
      });
      if (out.length >= maxBlocks) return out;
    }
  }
  return out;
}

/**
 * Identity for dedupe: same prose at distinct pedagogical positions
 * (different FEN / file / node / slot) must not collapse.
 */
export function blockIdentityFingerprint(input: {
  text: string;
  positionFen?: string;
  link?: FolderSheetLink | null;
  reference?: FolderSheetReference | null;
}): string {
  return fingerprintComment(
    [
      input.text,
      input.positionFen ?? '',
      input.link?.fileId ?? '',
      input.link?.gameIndex ?? '',
      input.link?.nodeId ?? '',
      input.link?.slot ?? '',
      input.link?.ply ?? '',
      input.reference?.kind ?? '',
      input.reference?.gameId ?? '',
      input.reference?.fileId ?? '',
      input.reference?.url ?? '',
      input.reference?.citation ?? '',
    ].join('\n'),
  );
}

export function sheetFingerprints(sheet: FolderSheet): Set<string> {
  return new Set(
    Object.values(sheet.blocks).map((b) =>
      blockIdentityFingerprint({
        text: b.text,
        positionFen: b.position?.fen,
        link: b.link,
        reference: b.reference,
      }),
    ),
  );
}

/** @deprecated Prefer blockIdentityFingerprint — kept for call-site compatibility. */
export function makeBlockFingerprint(text: string): string {
  return blockIdentityFingerprint({ text });
}

/** Remap repertoire file ids inside sheet links/references (folder duplication). */
export function remapFolderSheetFileIds(
  sheet: FolderSheet,
  fileIdMap: ReadonlyMap<string, string>,
): FolderSheet {
  if (!fileIdMap.size) return sheet;
  let changed = false;
  const blocks: Record<string, FolderSheetBlock> = {};
  for (const [id, block] of Object.entries(sheet.blocks)) {
    let next = block;
    if (block.link?.fileId && fileIdMap.has(block.link.fileId)) {
      next = {
        ...next,
        link: {
          ...next.link!,
          fileId: fileIdMap.get(block.link.fileId)!,
          sourceMissing: undefined,
        },
      };
      changed = true;
    }
    if (
      block.reference?.kind === 'repertoirePgn' &&
      block.reference.fileId &&
      fileIdMap.has(block.reference.fileId)
    ) {
      next = {
        ...next,
        reference: {
          ...next.reference!,
          fileId: fileIdMap.get(block.reference.fileId)!,
        },
      };
      changed = true;
    }
    if (next !== block) {
      next = {
        ...next,
        fingerprint: blockIdentityFingerprint({
          text: next.text,
          positionFen: next.position?.fen,
          link: next.link,
          reference: next.reference,
        }),
      };
    }
    blocks[id] = next;
  }
  return changed ? { ...sheet, blocks, updatedAt: new Date().toISOString() } : sheet;
}

export function deepCloneFolderSheet(sheet: FolderSheet, newFolderId: string): FolderSheet {
  const stamp = new Date().toISOString();
  const idMap = new Map<string, string>();
  const blocks: Record<string, FolderSheetBlock> = {};
  for (const [oldId, block] of Object.entries(sheet.blocks)) {
    const newId = `blk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}_${oldId.slice(-4)}`;
    idMap.set(oldId, newId);
    blocks[newId] = {
      ...block,
      id: newId,
      link: block.link ? { ...block.link } : undefined,
      position: block.position ? { ...block.position } : undefined,
      reference: block.reference ? { ...block.reference } : undefined,
      createdAt: stamp,
      updatedAt: stamp,
    };
  }
  const sections = sheet.sections.map((sec, i) => ({
    ...sec,
    id: `sec_${Date.now().toString(36)}_${i}_${Math.random().toString(36).slice(2, 6)}`,
    blockIds: sec.blockIds.map((id) => idMap.get(id)!).filter(Boolean),
  }));
  return {
    folderId: newFolderId,
    sections,
    blocks,
    createdAt: stamp,
    updatedAt: stamp,
  };
}

export function exportFolderSheetPlainText(
  sheet: FolderSheet,
  folderName: string,
  sectionTitle: (kind: FolderSheetSectionKind, customTitle?: string) => string,
): string {
  const lines: string[] = [
    `# ${folderName}`,
    `# folderId: ${sheet.folderId}`,
    `# updatedAt: ${sheet.updatedAt}`,
    '',
  ];
  for (const section of visibleFolderSheetSections(sheet)) {
    lines.push(`## ${sectionTitle(section.kind, section.title)}`);
    lines.push('');
    for (const id of section.blockIds) {
      const block = sheet.blocks[id];
      if (!block || !blockHasVisibleContent(block)) continue;
      if (block.text.trim()) lines.push(block.text.trim());
      if (block.position?.fen) {
        lines.push(`<!-- position fen=${block.position.fen} orientation=${block.position.orientation} -->`);
      }
      if (block.link?.fileId || block.reference) {
        const meta: string[] = [];
        if (block.link?.fileId) meta.push(`fileId=${block.link.fileId}`);
        if (block.link?.nodeId) meta.push(`nodeId=${block.link.nodeId}`);
        if (block.link?.sanPath?.length) meta.push(`san=${block.link.sanPath.join(' ')}`);
        if (block.reference?.kind) meta.push(`ref=${block.reference.kind}`);
        if (block.reference?.url) meta.push(`url=${block.reference.url}`);
        if (block.reference?.citation) meta.push(`citation=${block.reference.citation}`);
        if (meta.length) lines.push(`<!-- link: ${meta.join(' ')} -->`);
      }
      lines.push('');
    }
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

export function exportFolderSheetJson(sheet: FolderSheet): string {
  return `${JSON.stringify(sheet, null, 2)}\n`;
}

export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= items.length) return [...items];
  const next = [...items];
  const [item] = next.splice(from, 1);
  const clamped = Math.max(0, Math.min(to, next.length));
  next.splice(clamped, 0, item!);
  return next;
}

/** Mark broken source links when a PGN file disappears (position itself is kept). */
export function markBrokenFileLinks(sheet: FolderSheet, missingFileIds: ReadonlySet<string>): FolderSheet {
  if (!missingFileIds.size) return sheet;
  let changed = false;
  const blocks: Record<string, FolderSheetBlock> = {};
  for (const [id, block] of Object.entries(sheet.blocks)) {
    if (block.link?.fileId && missingFileIds.has(block.link.fileId) && !block.link.sourceMissing) {
      blocks[id] = { ...block, link: { ...block.link, sourceMissing: true } };
      changed = true;
    } else {
      blocks[id] = block;
    }
  }
  return changed ? { ...sheet, blocks, updatedAt: new Date().toISOString() } : sheet;
}
