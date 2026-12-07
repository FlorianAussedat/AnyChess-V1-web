/**
 * Lot 10 — list and resolve unresolved syncConflict markers on PGN body
 * shards and pedagogical folder sheets.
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

export type SyncConflictKind = 'pgn-body' | 'folder-sheet';

export type SyncConflictEntry = {
  id: string;
  kind: SyncConflictKind;
  docKey: string;
  /** Human label (file id or folder id). */
  documentId: string;
  title: string;
  currentPreview: string;
  alternatePreview: string;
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

function sheetPreview(sheet: Record<string, unknown> | null | undefined): string {
  if (!sheet) return '';
  const blocks = asRecord(sheet.blocks) ?? {};
  const texts: string[] = [];
  for (const block of Object.values(blocks)) {
    const b = asRecord(block);
    if (!b) continue;
    if (typeof b.text === 'string' && b.text.trim()) texts.push(b.text);
    const fen = asRecord(b.position)?.fen;
    if (typeof fen === 'string' && fen.trim()) texts.push(fen);
  }
  return previewText(texts.join(' · ') || String(sheet.folderId ?? ''));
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
      out.push({
        id: parsed.syncConflict.id || `pgn:${fileId}`,
        kind: 'pgn-body',
        docKey: key,
        documentId: fileId,
        title: `PGN ${fileId}`,
        currentPreview: previewText(String(parsed.pgnText ?? '')),
        alternatePreview: previewText(String(parsed.syncConflict.alternatePgnText ?? '')),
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
        out.push({
          id: sheet.syncConflict.id || `sheet:${folderId}`,
          kind: 'folder-sheet',
          docKey: StorageKeys.openingFolderSheets.key,
          documentId: folderId,
          title: `Fiche ${folderId}`,
          currentPreview: sheetPreview(sheet as unknown as Record<string, unknown>),
          alternatePreview: sheetPreview(
            sheet.syncConflict.alternate as unknown as Record<string, unknown>,
          ),
          preservedAt: sheet.syncConflict.preservedAt ?? null,
        });
      }
    }
  } catch {
    /* ignore */
  }

  return out.sort((a, b) => a.title.localeCompare(b.title));
}

export async function resolveSyncConflict(input: {
  entry: SyncConflictEntry;
  choice: ResolveSyncConflictChoice;
  storage?: KeyValueStorage;
}): Promise<{ ok: true } | { ok: false; reason: string }> {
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
    if (choice === 'keep-current') {
      const { syncConflict: _drop, ...rest } = envelope;
      await storage.setItem(entry.docKey, JSON.stringify(rest));
      return { ok: true };
    }
    if (choice === 'keep-alternate') {
      await storage.setItem(
        entry.docKey,
        JSON.stringify({
          version: 1 as const,
          pgnText: alternate,
          updatedAt: new Date().toISOString(),
        }),
      );
      return { ok: true };
    }
    // keep-both: materialize alternate under a sibling body key with real PGN content.
    const recoveryId = `${entry.documentId}~conflict-${Date.now().toString(36)}`;
    const recoveryKey = repertoireBodyKey(recoveryId);
    await storage.setItem(
      recoveryKey,
      JSON.stringify({
        version: 1,
        pgnText: alternate,
        updatedAt: new Date().toISOString(),
      }),
    );
    const { syncConflict: _drop, ...rest } = envelope;
    await storage.setItem(entry.docKey, JSON.stringify(rest));
    try {
      const repRaw = await storage.getItem(StorageKeys.repertoires.key);
      if (repRaw) {
        const rep = JSON.parse(repRaw) as {
          files?: Array<Record<string, unknown>>;
          [k: string]: unknown;
        };
        const files = Array.isArray(rep.files) ? [...rep.files] : [];
        const source = files.find((f) => f.id === entry.documentId);
        files.push({
          ...(source ?? {}),
          id: recoveryId,
          name: `${String(source?.name ?? entry.documentId)} (conflit)`,
          pgnText: '',
          updatedAt: new Date().toISOString(),
          importedAt:
            typeof source?.importedAt === 'string'
              ? source.importedAt
              : new Date().toISOString(),
        });
        await storage.setItem(
          StorageKeys.repertoires.key,
          JSON.stringify({ ...rep, files }),
        );
      }
    } catch {
      /* body shard still holds content even if index update fails */
    }
    return { ok: true };
  }

  // folder-sheet — sheets keyed by folderId; alternate is a full sheet snapshot.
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
  if (choice === 'keep-current') {
    const { syncConflict: _d, ...rest } = sheet;
    doc.sheets[entry.documentId] = rest as FolderSheet;
    await storage.setItem(StorageKeys.openingFolderSheets.key, JSON.stringify(doc));
    return { ok: true };
  }
  if (choice === 'keep-alternate') {
    doc.sheets[entry.documentId] = {
      ...alternate,
      folderId: entry.documentId,
      updatedAt: new Date().toISOString(),
    };
    await storage.setItem(StorageKeys.openingFolderSheets.key, JSON.stringify(doc));
    return { ok: true };
  }
  // keep-both: park alternate under a recovery folder key (content preserved).
  const recoveryId = `${entry.documentId}~conflict-${Date.now().toString(36)}`;
  const { syncConflict: _drop, ...current } = sheet;
  doc.sheets[entry.documentId] = current as FolderSheet;
  doc.sheets[recoveryId] = {
    ...alternate,
    folderId: recoveryId,
    updatedAt: new Date().toISOString(),
  };
  await storage.setItem(StorageKeys.openingFolderSheets.key, JSON.stringify(doc));
  return { ok: true };
}
