/**
 * Business-level validation of .anychess docs before any live write.
 * Distinguishes true corruption from historically legitimate orphans.
 */
import { StorageKeys } from '../storage/StorageKeys.ts';
import { SYNCABLE_STORAGE_KEYS } from '../cloud/syncableKeys.ts';
import {
  coerceRepertoireStore,
  emptyRepertoireStore,
} from '../repertoire/storage/types.ts';
import { isRepertoireBodyKey } from '../repertoire/storage/repertoireBodyShards.ts';
import { validateOpeningFolderSheets } from '../repertoire/openingFolderSheet.ts';
import { validateOpeningReviewLineActivation } from '../repertoire/openingReviewLineActivation.ts';
import { validateOpeningEnrichment } from '../repertoire/openingEnrichment.ts';
import { validateGameLibrarySnapshot } from '../gameLibrary/GameLibraryStore.ts';
import {
  isOpeningStatsBatchKey,
  openingStatsBatchKey,
  type OpeningStatsBatchDocument,
  type OpeningStatsMetaDocument,
} from '../openingStats/types.ts';
import {
  isOpeningStatsBatchPartKey,
  openingStatsBatchPartKey,
} from '../openingStats/softLimits.ts';
import { mergePreferencesDocument } from '../preferences/PreferencesStore.ts';
import { buildBackupInventory } from './inventory.ts';
import type {
  AnyChessBackupEnvelope,
  BackupInventory,
  BackupValidationIssue,
} from './types.ts';

function parseJson(raw: string | null): unknown {
  if (raw == null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined; // corrupt JSON distinct from null
  }
}

/**
 * OpeningMoveAttemptEvent stores atIso + atMs. Older fixtures/exports used `at`.
 * Accept the real schema and the legacy field so restore never drops history.
 */
function openingAttemptHasTimestamp(event: unknown): boolean {
  if (!event || typeof event !== 'object') return false;
  const rec = event as { atIso?: unknown; at?: unknown; atMs?: unknown };
  const iso =
    typeof rec.atIso === 'string' && rec.atIso
      ? rec.atIso
      : typeof rec.at === 'string' && rec.at
        ? rec.at
        : null;
  if (!iso) return false;
  if (typeof rec.atIso === 'string' && rec.atIso) {
    return typeof rec.atMs === 'number' && Number.isFinite(rec.atMs);
  }
  if (rec.atMs != null && (typeof rec.atMs !== 'number' || !Number.isFinite(rec.atMs))) {
    return false;
  }
  return true;
}

function folderHasCycle(
  folders: { id: string; parentId?: string | null }[],
): boolean {
  const byId = new Map(
    folders.map((f) => [f.id, f.parentId ?? null] as const),
  );
  for (const folder of folders) {
    const seen = new Set<string>();
    let cur: string | null = folder.id;
    while (cur) {
      if (seen.has(cur)) return true;
      seen.add(cur);
      const next = byId.get(cur);
      if (next === undefined) break;
      cur = next;
    }
  }
  return false;
}

export type BusinessValidationResult =
  | {
      ok: true;
      recomputedInventory: BackupInventory;
      orphanWarnings: string[];
    }
  | {
      ok: false;
      issue: BackupValidationIssue;
      detail?: string;
    };

/**
 * Validate schemas, graph integrity, shard presence, and recomputed inventory.
 */
export function validateBackupBusinessDocs(
  envelope: AnyChessBackupEnvelope,
): BusinessValidationResult {
  const { docs } = envelope;
  const orphanWarnings: string[] = [];

  // All fixed syncable keys must be present (null allowed) so a partial
  // archive with a valid digest cannot pass.
  for (const key of SYNCABLE_STORAGE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(docs, key)) {
      return {
        ok: false,
        issue: 'incomplete',
        detail: `missing-key:${key}`,
      };
    }
  }

  for (const [key, value] of Object.entries(docs)) {
    if (value != null && typeof value !== 'string') {
      return { ok: false, issue: 'corrupt', detail: `doc:${key}` };
    }
    if (value != null && parseJson(value) === undefined) {
      return { ok: false, issue: 'corrupt', detail: `json:${key}` };
    }
  }

  const repRaw = parseJson(docs[StorageKeys.repertoires.key] ?? null);
  if (repRaw === undefined) {
    return { ok: false, issue: 'corrupt', detail: 'repertoires-json' };
  }
  // Null / absent repertoire is a valid empty workspace (new account).
  const rep =
    repRaw == null
      ? emptyRepertoireStore()
      : coerceRepertoireStore(repRaw);
  if (!rep) {
    return { ok: false, issue: 'business-invalid', detail: 'repertoires-schema' };
  }
  const folderIds = new Set(rep.folders.map((f) => f.id));
  if (folderIds.size !== rep.folders.length) {
    return { ok: false, issue: 'incoherent-ids', detail: 'duplicate-folder' };
  }
  if (folderHasCycle(rep.folders)) {
    return { ok: false, issue: 'incoherent-ids', detail: 'folder-cycle' };
  }
  for (const folder of rep.folders) {
    if (
      folder.parentId != null &&
      folder.parentId !== '' &&
      !folderIds.has(folder.parentId)
    ) {
      return {
        ok: false,
        issue: 'incoherent-ids',
        detail: `folder-parent:${folder.id}`,
      };
    }
  }
  const fileIds = new Set<string>();
  for (const file of rep.files) {
    if (!file?.id || fileIds.has(file.id)) {
      return { ok: false, issue: 'incoherent-ids', detail: 'file-id' };
    }
    fileIds.add(file.id);
    if (file.folderId && !folderIds.has(file.folderId)) {
      return {
        ok: false,
        issue: 'incoherent-ids',
        detail: `file-folder:${file.id}`,
      };
    }
    const bodyKey = `anychess.repertoire.body.${file.id}.v1`;
    const hasInline =
      typeof file.pgnText === 'string' && file.pgnText.trim().length > 0;
    const body = docs[bodyKey];
    if (!hasInline && body == null && Object.prototype.hasOwnProperty.call(docs, bodyKey)) {
      // Explicit null body without inline PGN — incomplete content.
      return {
        ok: false,
        issue: 'incomplete',
        detail: `missing-pgn:${file.id}`,
      };
    }
    if (!hasInline && body == null) {
      // File listed without PGN payload: treat as incomplete archive.
      return {
        ok: false,
        issue: 'incomplete',
        detail: `missing-pgn:${file.id}`,
      };
    }
    if (body != null) {
      const env = parseJson(body);
      if (
        !env ||
        typeof env !== 'object' ||
        typeof (env as { pgnText?: unknown }).pgnText !== 'string'
      ) {
        return {
          ok: false,
          issue: 'business-invalid',
          detail: `body-schema:${file.id}`,
        };
      }
    }
  }

  // Orphan body shards (no file) — historically possible after partial deletes;
  // warn only, do not reject.
  for (const key of Object.keys(docs)) {
    if (!isRepertoireBodyKey(key)) continue;
    const id = key.replace(/^anychess\.repertoire\.body\./, '').replace(/\.v1$/, '');
    if (!fileIds.has(id)) {
      orphanWarnings.push(`orphan-body:${id}`);
    }
  }

  const sheets = validateOpeningFolderSheets(
    parseJson(docs[StorageKeys.openingFolderSheets.key] ?? null),
  );
  if (docs[StorageKeys.openingFolderSheets.key] != null && !sheets) {
    return {
      ok: false,
      issue: 'business-invalid',
      detail: 'folder-sheets-schema',
    };
  }
  if (sheets) {
    for (const folderId of Object.keys(sheets.sheets)) {
      if (!folderIds.has(folderId)) {
        orphanWarnings.push(`orphan-sheet:${folderId}`);
      }
    }
  }

  const activation = validateOpeningReviewLineActivation(
    parseJson(docs[StorageKeys.openingReviewLineActivation.key] ?? null),
  );
  if (
    docs[StorageKeys.openingReviewLineActivation.key] != null &&
    !activation
  ) {
    return {
      ok: false,
      issue: 'business-invalid',
      detail: 'activation-schema',
    };
  }
  if (activation) {
    for (const lineKey of Object.keys(activation.lines)) {
      const fileId = lineKey.split(':')[0] ?? '';
      if (fileId && !fileIds.has(fileId)) {
        orphanWarnings.push(`orphan-activation:${lineKey}`);
      }
    }
  }

  const enrich = validateOpeningEnrichment(
    parseJson(docs[StorageKeys.openingEnrichments.key] ?? null),
  );
  if (docs[StorageKeys.openingEnrichments.key] != null && !enrich) {
    return {
      ok: false,
      issue: 'business-invalid',
      detail: 'enrichment-schema',
    };
  }

  const masteryRaw = parseJson(docs[StorageKeys.openingLineMastery.key] ?? null);
  if (docs[StorageKeys.openingLineMastery.key] != null) {
    if (
      !masteryRaw ||
      typeof masteryRaw !== 'object' ||
      (masteryRaw as { version?: unknown }).version !== 1 ||
      typeof (masteryRaw as { lines?: unknown }).lines !== 'object'
    ) {
      return {
        ok: false,
        issue: 'business-invalid',
        detail: 'mastery-schema',
      };
    }
    for (const [lineKey, rec] of Object.entries(
      (masteryRaw as { lines: Record<string, unknown> }).lines,
    )) {
      if (!rec || typeof rec !== 'object' || Array.isArray(rec)) {
        return {
          ok: false,
          issue: 'business-invalid',
          detail: `mastery-line:${lineKey}`,
        };
      }
      const row = rec as Record<string, unknown>;
      if (!Array.isArray(row.recent)) {
        return {
          ok: false,
          issue: 'business-invalid',
          detail: `mastery-srs:${lineKey}`,
        };
      }
      if (
        typeof row.totalAttempts !== 'number' ||
        typeof row.totalSuccesses !== 'number' ||
        typeof row.lastRevisionAt !== 'string'
      ) {
        return {
          ok: false,
          issue: 'business-invalid',
          detail: `mastery-srs-fields:${lineKey}`,
        };
      }
      const fileId = lineKey.split(':')[0] ?? '';
      if (fileId && !fileIds.has(fileId)) {
        orphanWarnings.push(`orphan-mastery:${lineKey}`);
      }
    }
  }

  const statsMeta = parseJson(
    docs[StorageKeys.openingStatsMeta.key] ?? null,
  ) as OpeningStatsMetaDocument | null | undefined;
  if (docs[StorageKeys.openingStatsMeta.key] != null) {
    if (
      !statsMeta ||
      typeof statsMeta !== 'object' ||
      statsMeta.schemaVersion !== 1 ||
      !Array.isArray(statsMeta.batchMonths)
    ) {
      return {
        ok: false,
        issue: 'business-invalid',
        detail: 'stats-meta-schema',
      };
    }
    // Every referenced month (and soft-sharded parts) must be present in docs.
    for (const month of statsMeta.batchMonths) {
      if (typeof month !== 'string' || !/^\d{4}-\d{2}$/.test(month)) {
        return {
          ok: false,
          issue: 'business-invalid',
          detail: `stats-month:${String(month)}`,
        };
      }
      const partCount = statsMeta.batchParts?.[month];
      if (typeof partCount === 'number' && partCount > 0) {
        for (let i = 0; i < Math.floor(partCount); i += 1) {
          const partKey = openingStatsBatchPartKey(month, i);
          if (docs[partKey] == null) {
            return {
              ok: false,
              issue: 'incomplete',
              detail: `missing-batch-part:${partKey}`,
            };
          }
        }
      } else {
        const baseKey = openingStatsBatchKey(month);
        const hasBase = docs[baseKey] != null;
        const hasPart = Object.keys(docs).some(
          (k) =>
            isOpeningStatsBatchPartKey(k) &&
            k.includes(`.${month}.p`) &&
            docs[k] != null,
        );
        if (!hasBase && !hasPart) {
          return {
            ok: false,
            issue: 'incomplete',
            detail: `missing-batch:${month}`,
          };
        }
      }
    }
  }
  const attemptIds = new Set<string>();
  for (const key of Object.keys(docs)) {
    if (!isOpeningStatsBatchKey(key)) continue;
    // Null placeholders appear when listExtended includes a monthly key that
    // was superseded by soft-sharded parts — skip empty slots.
    if (docs[key] == null) continue;
    const batch = parseJson(docs[key]) as OpeningStatsBatchDocument | null | undefined;
    if (
      !batch ||
      typeof batch !== 'object' ||
      batch.schemaVersion !== 1 ||
      typeof batch.month !== 'string' ||
      !Array.isArray(batch.events) ||
      !Array.isArray(batch.sessions)
    ) {
      return {
        ok: false,
        issue: 'business-invalid',
        detail: `stats-batch:${key}`,
      };
    }
    for (const event of batch.events) {
      const id = (event as { id?: unknown })?.id;
      if (typeof id !== 'string' || !id) {
        return {
          ok: false,
          issue: 'incoherent-ids',
          detail: `attempt-id:${key}`,
        };
      }
      if (!openingAttemptHasTimestamp(event)) {
        return {
          ok: false,
          issue: 'business-invalid',
          detail: `attempt-at:${key}:${id}`,
        };
      }
      if (attemptIds.has(id)) {
        return {
          ok: false,
          issue: 'incoherent-ids',
          detail: `duplicate-attempt:${id}`,
        };
      }
      attemptIds.add(id);
    }
  }

  if (docs[StorageKeys.gameLibrary.key] != null) {
    const games = validateGameLibrarySnapshot(
      parseJson(docs[StorageKeys.gameLibrary.key] ?? null),
    );
    if (!games) {
      return {
        ok: false,
        issue: 'business-invalid',
        detail: 'game-library-schema',
      };
    }
  }

  if (docs[StorageKeys.userPreferences.key] != null) {
    const prefs = mergePreferencesDocument(
      parseJson(docs[StorageKeys.userPreferences.key] ?? null),
    );
    if (!prefs) {
      return {
        ok: false,
        issue: 'business-invalid',
        detail: 'preferences-schema',
      };
    }
  }

  const recomputed = buildBackupInventory(docs);
  const declared = envelope.inventory;
  const fields: (keyof BackupInventory)[] = [
    'folderCount',
    'fileCount',
    'lineCount',
    'sheetCount',
    'attemptCount',
    'gameCount',
    'preferencesIncluded',
    'docKeyCount',
  ];
  for (const field of fields) {
    if (declared[field] !== recomputed[field]) {
      return {
        ok: false,
        issue: 'inventory-mismatch',
        detail: `${field}:${declared[field]}!=${recomputed[field]}`,
      };
    }
  }

  return { ok: true, recomputedInventory: recomputed, orphanWarnings };
}
