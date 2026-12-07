/**
 * Lot 10 — list and resolve unresolved syncConflict markers on PGN body
 * shards and pedagogical folder sheets.
 *
 * keep-both creates real repertoire entities via business services — never
 * orphan body shards or sheets keyed to missing folders.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import {
  fileIdFromRepertoireBodyKey,
  isRepertoireBodyKey,
  repertoireBodyKey,
  type RepertoireBodyEnvelope,
} from '../repertoire/storage/repertoireBodyShards.ts';
import type { FolderSheet } from '../repertoire/openingFolderSheet.ts';
import { listExtendedSyncableStorageKeys } from './syncableKeys.ts';
import { AsyncStorageRepertoireStorage } from '../repertoire/storage/AsyncStorageRepertoireStorage.ts';
import {
  RepertoireService,
  repertoireService as liveRepertoireService,
} from '../repertoire/RepertoireService.ts';
import {
  OpeningFolderSheetStore,
  openingFolderSheetStore as liveFolderSheetStore,
} from '../repertoire/OpeningFolderSheetStore.ts';

export type SyncConflictKind = 'pgn-body' | 'folder-sheet';

export type SyncConflictEntry = {
  id: string;
  kind: SyncConflictKind;
  docKey: string;
  /** Human label (file id or folder id). */
  documentId: string;
  title: string;
  /** Short list preview (≤160 chars). */
  currentPreview: string;
  alternatePreview: string;
  /** Full content for consultable resolution UI. */
  currentFull: string;
  alternateFull: string;
  preservedAt: string | null;
};

export type ResolveSyncConflictChoice = 'keep-current' | 'keep-alternate' | 'keep-both';

function previewText(text: string, max = 160): string {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1)}…`;
}

function asRecord(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

function sheetFullText(sheet: Record<string, unknown> | null | undefined): string {
  if (!sheet) return '';
  const blocks = asRecord(sheet.blocks) ?? {};
  const texts: string[] = [];
  for (const block of Object.values(blocks)) {
    const b = asRecord(block);
    if (!b) continue;
    if (typeof b.text === 'string' && b.text.trim()) texts.push(b.text);
    const fen = asRecord(b.position)?.fen;
    if (typeof fen === 'string' && fen.trim()) texts.push(`FEN ${fen}`);
    const ref = asRecord(b.reference);
    if (ref && typeof ref.label === 'string' && ref.label.trim()) texts.push(ref.label);
  }
  return texts.join('\n') || String(sheet.folderId ?? '');
}

function sheetPreview(sheet: Record<string, unknown> | null | undefined): string {
  return previewText(sheetFullText(sheet));
}

function usesDefaultStorage(storage: KeyValueStorage): boolean {
  return storage === defaultKeyValueStorage;
}

function repertoireFor(storage: KeyValueStorage): RepertoireService {
  if (usesDefaultStorage(storage)) return liveRepertoireService;
  return new RepertoireService(new AsyncStorageRepertoireStorage(storage));
}

function sheetsFor(storage: KeyValueStorage): OpeningFolderSheetStore {
  if (usesDefaultStorage(storage)) return liveFolderSheetStore;
  return new OpeningFolderSheetStore(storage);
}

export async function listUnresolvedSyncConflicts(
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<SyncConflictEntry[]> {
  const keys = await listExtendedSyncableStorageKeys(storage, [
    StorageKeys.openingFolderSheets.key,
  ]);
  const out: SyncConflictEntry[] = [];

  for (const key of keys) {
    if (!isRepertoireBodyKey(key)) continue;
    let raw: string | null = null;
    try {
      raw = await storage.getItem(key);
    } catch {
      continue;
    }
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as Partial<RepertoireBodyEnvelope>;
      if (parsed.syncConflict?.unresolved !== true) continue;
      const fileId = fileIdFromRepertoireBodyKey(key) ?? key;
      const currentFull = String(parsed.pgnText ?? '');
      const alternateFull = String(parsed.syncConflict.alternatePgnText ?? '');
      out.push({
        id: parsed.syncConflict.id || `pgn:${fileId}`,
        kind: 'pgn-body',
        docKey: key,
        documentId: fileId,
        title: `PGN ${fileId}`,
        currentPreview: previewText(currentFull),
        alternatePreview: previewText(alternateFull),
        currentFull,
        alternateFull,
        preservedAt: parsed.syncConflict.preservedAt ?? null,
      });
    } catch {
      /* ignore */
    }
  }

  try {
    const sheetsRaw = await storage.getItem(StorageKeys.openingFolderSheets.key);
    if (sheetsRaw) {
      const doc = JSON.parse(sheetsRaw) as {
        sheets?: Record<string, FolderSheet>;
      };
      for (const [folderId, sheet] of Object.entries(doc.sheets ?? {})) {
        if (sheet.syncConflict?.unresolved !== true) continue;
        const currentFull = sheetFullText(sheet as unknown as Record<string, unknown>);
        const alternateFull = sheetFullText(
          sheet.syncConflict.alternate as unknown as Record<string, unknown>,
        );
        out.push({
          id: sheet.syncConflict.id || `sheet:${folderId}`,
          kind: 'folder-sheet',
          docKey: StorageKeys.openingFolderSheets.key,
          documentId: folderId,
          title: `Fiche ${folderId}`,
          currentPreview: previewText(currentFull),
          alternatePreview: previewText(alternateFull),
          currentFull,
          alternateFull,
          preservedAt: sheet.syncConflict.preservedAt ?? null,
        });
      }
    }
  } catch {
    /* ignore */
  }

  return out.sort((a, b) => a.title.localeCompare(b.title));
}

async function clearPgnConflict(
  storage: KeyValueStorage,
  entry: SyncConflictEntry,
  envelope: RepertoireBodyEnvelope,
  pgnText: string,
): Promise<void> {
  await storage.setItem(
    entry.docKey,
    JSON.stringify({
      version: 1 as const,
      pgnText,
      updatedAt: new Date().toISOString(),
    }),
  );
  // Drop unresolved marker by rewriting without syncConflict.
  void envelope;
}

export async function resolveSyncConflict(input: {
  entry: SyncConflictEntry;
  choice: ResolveSyncConflictChoice;
  storage?: KeyValueStorage;
}): Promise<{ ok: true; createdId?: string } | { ok: false; reason: string }> {
  const storage = input.storage ?? defaultKeyValueStorage;
  const { entry, choice } = input;

  if (entry.kind === 'pgn-body') {
    const raw = await storage.getItem(entry.docKey);
    if (!raw) return { ok: false, reason: 'missing-doc' };
    let envelope: RepertoireBodyEnvelope;
    try {
      envelope = JSON.parse(raw) as RepertoireBodyEnvelope;
    } catch {
      return { ok: false, reason: 'corrupt' };
    }
    if (!envelope.syncConflict?.unresolved) return { ok: false, reason: 'already-resolved' };
    const alternate = envelope.syncConflict.alternatePgnText;
    if (typeof alternate !== 'string') return { ok: false, reason: 'missing-alternate' };

    if (choice === 'keep-current') {
      const { syncConflict: _drop, ...rest } = envelope;
      await storage.setItem(entry.docKey, JSON.stringify(rest));
      return { ok: true };
    }
    if (choice === 'keep-alternate') {
      await clearPgnConflict(storage, entry, envelope, alternate);
      return { ok: true };
    }

    // keep-both: real repertoire file via RepertoireService.importPgn.
    const svc = repertoireFor(storage);
    try {
      await svc.ensureLoaded();
    } catch (e) {
      return {
        ok: false,
        reason: `repertoire-load-failed:${e instanceof Error ? e.message : String(e)}`,
      };
    }
    const source = svc.getFile(entry.documentId);
    if (!source) {
      return { ok: false, reason: 'source-file-missing' };
    }
    const folder = svc.getFolder(source.folderId);
    if (!folder) {
      return { ok: false, reason: 'source-folder-missing' };
    }
    let created;
    try {
      created = await svc.importPgn(
        source.folderId,
        source.filename.replace(/\.pgn$/i, '') + '-conflit.pgn',
        alternate,
        `${source.displayName ?? source.filename} (conflit)`,
      );
    } catch (e) {
      // Conflict marker stays — never announce success without the second file.
      return {
        ok: false,
        reason: `keep-both-import-failed:${e instanceof Error ? e.message : String(e)}`,
      };
    }
    // Verify body shard exists for the new file before clearing the marker.
    const createdBody = await storage.getItem(repertoireBodyKey(created.id));
    const createdIndex = svc.getFile(created.id);
    if (!createdIndex) {
      return { ok: false, reason: 'keep-both-index-missing' };
    }
    if (!createdBody && !(createdIndex.pgnText && createdIndex.pgnText.trim())) {
      return { ok: false, reason: 'keep-both-body-missing' };
    }
    const { syncConflict: _drop, ...rest } = envelope;
    await storage.setItem(entry.docKey, JSON.stringify(rest));
    if (usesDefaultStorage(storage)) {
      liveRepertoireService.discardCachedSnapshot();
    }
    return { ok: true, createdId: created.id };
  }

  // folder-sheet — keep-both creates a real folder + accessible sheet.
  const sheetsRaw = await storage.getItem(StorageKeys.openingFolderSheets.key);
  if (!sheetsRaw) return { ok: false, reason: 'missing-doc' };
  let doc: {
    version?: number;
    sheets: Record<string, FolderSheet>;
    syncDeletedIds?: string[];
  };
  try {
    doc = JSON.parse(sheetsRaw);
  } catch {
    return { ok: false, reason: 'corrupt' };
  }
  const sheet = doc.sheets?.[entry.documentId];
  if (!sheet?.syncConflict || sheet.syncConflict.unresolved !== true) {
    return { ok: false, reason: 'already-resolved' };
  }
  const alternate = sheet.syncConflict.alternate;
  if (!alternate) return { ok: false, reason: 'missing-alternate' };

  if (choice === 'keep-current') {
    const { syncConflict: _d, ...rest } = sheet;
    doc.sheets[entry.documentId] = rest as FolderSheet;
    await storage.setItem(StorageKeys.openingFolderSheets.key, JSON.stringify(doc));
    sheetsFor(storage).discardCachedSnapshot();
    return { ok: true };
  }
  if (choice === 'keep-alternate') {
    doc.sheets[entry.documentId] = {
      ...alternate,
      folderId: entry.documentId,
      updatedAt: new Date().toISOString(),
    };
    await storage.setItem(StorageKeys.openingFolderSheets.key, JSON.stringify(doc));
    sheetsFor(storage).discardCachedSnapshot();
    return { ok: true };
  }

  const svc = repertoireFor(storage);
  const sheetStore = sheetsFor(storage);
  try {
    await svc.ensureLoaded();
  } catch (e) {
    return {
      ok: false,
      reason: `repertoire-load-failed:${e instanceof Error ? e.message : String(e)}`,
    };
  }
  const sourceFolder = svc.getFolder(entry.documentId);
  if (!sourceFolder) {
    return { ok: false, reason: 'source-folder-missing' };
  }
  let createdFolder;
  try {
    createdFolder = await svc.createFolder(
      `${sourceFolder.name} (conflit)`,
      sourceFolder.side === 'black' ? 'black' : 'white',
      sourceFolder.enabled !== false,
      sourceFolder.parentId ?? null,
    );
  } catch (e) {
    return {
      ok: false,
      reason: `keep-both-folder-failed:${e instanceof Error ? e.message : String(e)}`,
    };
  }

  try {
    sheetStore.discardCachedSnapshot();
    await sheetStore.ensureLoaded();
    // Seed current sheet onto the new folder, then replace with the alternate snapshot.
    await sheetStore.cloneSheetToFolder(entry.documentId, createdFolder.id);
    await sheetStore.replaceSheet(createdFolder.id, {
      ...alternate,
      folderId: createdFolder.id,
      updatedAt: new Date().toISOString(),
    });
  } catch (e) {
    // Roll back the empty conflict folder so we do not leave an orphan.
    try {
      await svc.deleteFolderSubtree(createdFolder.id);
    } catch {
      try {
        await svc.deleteFolder(createdFolder.id);
      } catch {
        /* best effort */
      }
    }
    return {
      ok: false,
      reason: `keep-both-sheet-failed:${e instanceof Error ? e.message : String(e)}`,
    };
  }

  // Verify folder + sheet are consultable before clearing the marker.
  const verifyFolder = svc.getFolder(createdFolder.id);
  sheetStore.discardCachedSnapshot();
  await sheetStore.ensureLoaded();
  const verifySheet = (await sheetStore.ensureLoaded()).sheets[createdFolder.id];
  if (!verifyFolder || !verifySheet) {
    return { ok: false, reason: 'keep-both-verify-failed' };
  }

  const { syncConflict: _drop, ...current } = sheet;
  // Re-read sheets doc after store writes.
  const afterRaw = await storage.getItem(StorageKeys.openingFolderSheets.key);
  if (!afterRaw) return { ok: false, reason: 'sheets-missing-after-create' };
  const afterDoc = JSON.parse(afterRaw) as typeof doc;
  if (!afterDoc.sheets[entry.documentId]) {
    return { ok: false, reason: 'original-sheet-missing' };
  }
  afterDoc.sheets[entry.documentId] = current as FolderSheet;
  await storage.setItem(StorageKeys.openingFolderSheets.key, JSON.stringify(afterDoc));
  sheetStore.discardCachedSnapshot();
  if (usesDefaultStorage(storage)) {
    liveRepertoireService.discardCachedSnapshot();
    liveFolderSheetStore.discardCachedSnapshot();
  }
  return { ok: true, createdId: createdFolder.id };
}
