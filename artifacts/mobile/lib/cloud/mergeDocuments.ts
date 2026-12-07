import { documentPayloadsEqual, stableJson } from './documentEquality.ts';
import { migrateOpeningHierarchy } from '../repertoire/folderTree.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { mergeEndgameTrainingDocuments } from '../endgameTraining/persistence/defendDrawReview.ts';
import { mergeTheoreticalDocuments } from '../theoreticalEndgame/persistence/TheoreticalEndgameStore.ts';
import { getPositionById } from '../endgameTraining/selection/selectors.ts';
import { mergeRecordDocument } from '../records/scoreDocument.ts';
import { isOpeningStatsBatchKey } from '../openingStats/types.ts';
import { isRepertoireBodyKey } from '../repertoire/storage/repertoireBodyShards.ts';
import {
  mergeOpeningStatsBatchPayload,
  mergeOpeningStatsMetaPayload,
} from '../openingStats/OpeningStatsStore.ts';
import {
  parseWorkspaceGeneration,
  WORKSPACE_GENERATION_DOC_KEY,
} from './workspaceGeneration.ts';
import {
  lastFiveRevisionResults,
  type OpeningRevisionResult,
} from '../repertoire/openingMastery.ts';
import {
  COMMUNITY_DOWNLOADS_KEY,
  mergeCommunityDownloadsPayload,
} from '../communityRepertoires/provenance.ts';

function compareText(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }

function newerIso(a?: string, b?: string): string {
  if (!a) return b ?? '';
  if (!b) return a;
  return a >= b ? a : b;
}

function asRecord(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

function parseJson(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function mergeById<T extends { id: string }>(
  left: T[],
  right: T[],
  deleted: Set<string>,
  pick: (a: T, b: T) => T,
): T[] {
  const map = new Map<string, T>();
  for (const item of [...left, ...right]) {
    if (!item?.id || deleted.has(item.id)) continue;
    const prev = map.get(item.id);
    map.set(item.id, prev ? pick(prev, item) : item);
  }
  return [...map.values()];
}

function timestampOf(item: object): string {
  const row = item as { updatedAt?: string | number; importedAt?: string | number; createdAt?: string | number; source?: { importedAt?: number } };
  const at = row.updatedAt || row.importedAt || row.createdAt || row.source?.importedAt || '';
  return typeof at === 'number' ? new Date(at).toISOString() : at;
}

/** Stable recovery IDs keep PGN versions without generating a new copy on every sync. */
function contentHash(text: string): string {
  let a = 2166136261, b = 5381;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 16777619);
    b = Math.imul(b, 33) ^ text.charCodeAt(i);
  }
  return (a >>> 0).toString(16) + (b >>> 0).toString(16);
}
function mergeStudies<T extends { id: string }>(left: T[], right: T[], deleted: Set<string>, content: (item: T) => string): T[] {
  const map = new Map<string, T>();
  for (const item of [...left, ...right].sort((a, b) => compareText(stableJson(a), stableJson(b)))) {
    if (!item?.id || deleted.has(item.id)) continue;
    const previous = map.get(item.id);
    if (!previous) { map.set(item.id, item); continue; }
    const older = timestampOf(previous) > timestampOf(item) ? item : previous;
    const newer = older === item ? previous : item;
    if (content(previous) !== content(item)) {
      const id = `${item.id}~recovery-${contentHash(content(older))}`;
      if (!deleted.has(id)) {
        const recovery = { ...older, id } as T & { filename?: string; displayName?: string; fingerprint?: string };
        if (typeof recovery.filename === 'string') recovery.filename = recovery.filename.replace(/\.pgn$/i, '') + ` [${id.slice(-8)}].pgn`;
        if ('displayName' in recovery) recovery.displayName = `${recovery.displayName ?? 'PGN'} [${id.slice(-8)}]`;
        if (recovery.fingerprint) recovery.fingerprint += `:${id}`;
        map.set(id, recovery);
      }
    }
    map.set(item.id, newer);
  }
  return [...map.values()].sort((a, b) => compareText(a.id, b.id));
}

/**
 * LWW by updatedAt, but keep additive 0.0.8 fields (sortIndex) when a newer
 * 0.0.7-shaped record omits them — Stable must not silently wipe ranking.
 */
function mergeRepertoireRecord<T extends { id: string; updatedAt?: string; sortIndex?: number }>(
  left: T,
  right: T,
): T {
  const newer = timestampOf(left) >= timestampOf(right) ? left : right;
  const older = newer === left ? right : left;
  if (typeof newer.sortIndex === 'number') return newer;
  if (typeof older.sortIndex === 'number') {
    return { ...newer, sortIndex: older.sortIndex };
  }
  return newer;
}

function mergeRepertoire(local: unknown, remote: unknown): unknown {
  const a = asRecord(local);
  const b = asRecord(remote);
  if (!a) return b;
  if (!b) return a;
  const deleted = new Set<string>([
    ...((a.syncDeletedIds as string[]) ?? []),
    ...((b.syncDeletedIds as string[]) ?? []),
  ]);
  const folders = mergeById(
    (Array.isArray(a.folders) ? a.folders : []) as {
      id: string;
      updatedAt?: string;
      sortIndex?: number;
    }[],
    (Array.isArray(b.folders) ? b.folders : []) as {
      id: string;
      updatedAt?: string;
      sortIndex?: number;
    }[],
    deleted,
    mergeRepertoireRecord,
  );
  const filesLeft = (Array.isArray(a.files) ? a.files : []) as {
    id: string;
    filename?: string;
    pgnText?: string;
    importedAt?: string;
    updatedAt?: string;
    sortIndex?: number;
  }[];
  const filesRight = (Array.isArray(b.files) ? b.files : []) as typeof filesLeft;
  const byIdLeft = new Map(filesLeft.map((f) => [f.id, f]));
  const byIdRight = new Map(filesRight.map((f) => [f.id, f]));
  // Keep mergeStudies recovery semantics; only back-fill additive sortIndex.
  const deduped = mergeStudies(
    filesLeft,
    filesRight,
    deleted,
    (file) => file.pgnText ?? '',
  ).map((file) => {
    if (typeof file.sortIndex === 'number') return file;
    const left = byIdLeft.get(file.id);
    const right = byIdRight.get(file.id);
    const inherited =
      (typeof left?.sortIndex === 'number' ? left.sortIndex : undefined) ??
      (typeof right?.sortIndex === 'number' ? right.sortIndex : undefined);
    return typeof inherited === 'number' ? { ...file, sortIndex: inherited } : file;
  });
  const merged = migrateOpeningHierarchy({
    version: 2 as const,
    folders: folders as { id: string; name: string; parentId?: string | null }[],
    files: deduped as { id: string; folderId: string; filename: string }[],
    syncDeletedIds: [...deleted],
  }).snapshot;
  return {
    ...a,
    ...b,
    ...merged,
    version: 2,
    folders: merged.folders,
    files: merged.files,
    syncDeletedIds: [...deleted],
  };
}

function mergeGameLibrary(local: unknown, remote: unknown): unknown {
  const a = asRecord(local);
  const b = asRecord(remote);
  if (!a) return b;
  if (!b) return a;
  const deleted = new Set<string>([
    ...((a.syncDeletedIds as string[]) ?? []),
    ...((b.syncDeletedIds as string[]) ?? []),
  ]);
  const folders = mergeById(
    (Array.isArray(a.folders) ? a.folders : []) as { id: string; updatedAt?: string }[],
    (Array.isArray(b.folders) ? b.folders : []) as { id: string; updatedAt?: string }[],
    deleted,
    (x, y) => (timestampOf(x) >= timestampOf(y) ? x : y),
  );
  const left = (Array.isArray(a.games) ? a.games : []) as { id: string; source?: { rawPgn?: string }; moves?: unknown }[];
  const right = (Array.isArray(b.games) ? b.games : []) as typeof left;
  const deduped = mergeStudies(left, right, deleted, game => game.source?.rawPgn ?? stableJson(game.moves ?? []));
  return { ...a, ...b, folders, games: deduped, syncDeletedIds: [...deleted] };
}

function deletedIdSet(...sources: unknown[]): Set<string> {
  const ids = new Set<string>();
  for (const source of sources) {
    const record = asRecord(source);
    const list = record?.syncDeletedIds;
    if (!Array.isArray(list)) continue;
    for (const id of list) {
      if (typeof id === 'string' && id) ids.add(id);
    }
  }
  return ids;
}

function dropDeletedKeys(
  bag: Record<string, unknown>,
  deleted: Set<string>,
): Record<string, unknown> {
  if (deleted.size === 0) return bag;
  const next = { ...bag };
  for (const id of deleted) delete next[id];
  return next;
}

type MasteryAttemptLedgerEntry = {
  id: string;
  result: OpeningRevisionResult;
  atIso: string;
};

function isMasteryResult(value: unknown): value is OpeningRevisionResult {
  return value === 'success' || value === 'failure';
}

function readMasteryLedger(row: Record<string, unknown>): MasteryAttemptLedgerEntry[] {
  const raw = row.attemptLedger;
  if (!Array.isArray(raw)) return [];
  const out: MasteryAttemptLedgerEntry[] = [];
  for (const entry of raw) {
    const rec = asRecord(entry);
    if (!rec) continue;
    if (typeof rec.id !== 'string' || !rec.id) continue;
    if (!isMasteryResult(rec.result)) continue;
    if (typeof rec.atIso !== 'string' || !rec.atIso) continue;
    out.push({ id: rec.id, result: rec.result, atIso: rec.atIso });
  }
  return out;
}

/**
 * Merge opening-line mastery without Math.max(totalAttempts).
 * Prefer durable attemptLedger ids; fall back to concatenating distinct recent windows.
 */
function mergeMasteryLineRecords(
  left: Record<string, unknown>,
  right: Record<string, unknown>,
): Record<string, unknown> {
  const leftLedger = readMasteryLedger(left);
  const rightLedger = readMasteryLedger(right);
  if (leftLedger.length > 0 || rightLedger.length > 0) {
    const byId = new Map<string, MasteryAttemptLedgerEntry>();
    for (const entry of [...leftLedger, ...rightLedger]) {
      if (!byId.has(entry.id)) byId.set(entry.id, entry);
    }
    const attemptLedger = [...byId.values()].sort((a, b) =>
      a.atIso < b.atIso ? -1 : a.atIso > b.atIso ? 1 : a.id.localeCompare(b.id),
    );
    const recent = lastFiveRevisionResults(attemptLedger.map((e) => e.result));
    const totalAttempts = attemptLedger.length;
    const totalSuccesses = attemptLedger.filter((e) => e.result === 'success').length;
    const lastRevisionAt =
      attemptLedger[attemptLedger.length - 1]?.atIso ??
      newerIso(
        typeof left.lastRevisionAt === 'string' ? left.lastRevisionAt : '',
        typeof right.lastRevisionAt === 'string' ? right.lastRevisionAt : '',
      );
    return {
      ...left,
      ...right,
      recent,
      totalAttempts,
      totalSuccesses,
      lastRevisionAt,
      attemptLedger,
    };
  }

  // Legacy rows without ledger: if both sides advanced independently (different
  // lastRevisionAt), sum counters and concatenate recent histories.
  const at = typeof left.lastRevisionAt === 'string' ? left.lastRevisionAt : '';
  const bt = typeof right.lastRevisionAt === 'string' ? right.lastRevisionAt : '';
  const leftRecent = Array.isArray(left.recent)
    ? left.recent.filter(isMasteryResult)
    : [];
  const rightRecent = Array.isArray(right.recent)
    ? right.recent.filter(isMasteryResult)
    : [];
  if (at && bt && at !== bt) {
    const combinedRecent = lastFiveRevisionResults([...leftRecent, ...rightRecent]);
    const leftAttempts =
      typeof left.totalAttempts === 'number' ? Math.max(0, Math.floor(left.totalAttempts)) : 0;
    const rightAttempts =
      typeof right.totalAttempts === 'number' ? Math.max(0, Math.floor(right.totalAttempts)) : 0;
    const leftSuccesses =
      typeof left.totalSuccesses === 'number' ? Math.max(0, Math.floor(left.totalSuccesses)) : 0;
    const rightSuccesses =
      typeof right.totalSuccesses === 'number' ? Math.max(0, Math.floor(right.totalSuccesses)) : 0;
    return {
      ...(at > bt ? right : left),
      ...(at > bt ? left : right),
      recent: combinedRecent,
      totalAttempts: leftAttempts + rightAttempts,
      totalSuccesses: leftSuccesses + rightSuccesses,
      lastRevisionAt: newerIso(at, bt),
    };
  }
  const winner = at > bt || (at === bt && stableJson(left) >= stableJson(right)) ? left : right;
  return { ...winner };
}

function mergeEntries(left: unknown, right: unknown): Record<string, unknown> {
  const a = asRecord(left) ?? {}, b = asRecord(right) ?? {};
  const out: Record<string, unknown> = {};
  for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
    const x = asRecord(a[key]), y = asRecord(b[key]);
    if (!x || !y) { out[key] = a[key] ?? b[key]; continue; }
    const at = String(x.lastRevisionAt ?? x.updatedAt ?? ''), bt = String(y.lastRevisionAt ?? y.updatedAt ?? '');
    const winner = at > bt || (at === bt && stableJson(x) >= stableJson(y)) ? x : y;
    const merged = { ...winner };
    // Generic keyed docs: never Math.max attempts — LWW on the winner's counters.
    // openingLineMastery uses mergeMasteryLineRecords instead.
    out[key] = merged;
  }
  return out;
}

function mergeOpeningLineMastery(local: unknown, remote: unknown): unknown {
  const a = asRecord(local);
  const b = asRecord(remote);
  if (!a) return b;
  if (!b) return a;
  const deleted = deletedIdSet(a, b);
  const leftLines = asRecord(a.lines) ?? {};
  const rightLines = asRecord(b.lines) ?? {};
  const lines: Record<string, unknown> = {};
  for (const key of [...new Set([...Object.keys(leftLines), ...Object.keys(rightLines)])].sort()) {
    if (deleted.has(key)) continue;
    const x = asRecord(leftLines[key]);
    const y = asRecord(rightLines[key]);
    if (!x || !y) {
      lines[key] = leftLines[key] ?? rightLines[key];
      continue;
    }
    lines[key] = mergeMasteryLineRecords(x, y);
  }
  const retired = dropDeletedKeys(mergeEntries(a.retired, b.retired), deleted);
  return {
    version: 1,
    lines,
    ...(Object.keys(retired).length ? { retired } : {}),
    syncDeletedIds: [...deleted],
  };
}

function mergeWorkspaceGeneration(local: unknown, remote: unknown): unknown {
  const a = parseWorkspaceGeneration(local == null ? null : JSON.stringify(local));
  const b = parseWorkspaceGeneration(remote == null ? null : JSON.stringify(remote));
  // Prefer parsed docs; when inputs are already objects, re-parse from records.
  const left =
    a ??
    (asRecord(local)
      ? parseWorkspaceGeneration(JSON.stringify(local))
      : null);
  const right =
    b ??
    (asRecord(remote)
      ? parseWorkspaceGeneration(JSON.stringify(remote))
      : null);
  if (!left) return right ?? remote ?? local;
  if (!right) return left;
  if (right.generation > left.generation) return right;
  if (left.generation > right.generation) return left;
  return left.updatedAtIso >= right.updatedAtIso ? left : right;
}

function mergeKeyedRecords(local: unknown, remote: unknown): unknown {
  const a = asRecord(local);
  const b = asRecord(remote);
  if (!a) return b;
  if (!b) return a;
  const deleted = deletedIdSet(a, b);
  const records = dropDeletedKeys(
    mergeEntries(a.records, b.records),
    deleted,
  );
  if (a.records || b.records) {
    return { ...a, ...b, records, syncDeletedIds: [...deleted] };
  }
  const lines = dropDeletedKeys(
    mergeEntries(a.lines, b.lines),
    deleted,
  );
  if (a.lines || b.lines) {
    return { ...a, ...b, lines, syncDeletedIds: [...deleted] };
  }
  const jobs = dropDeletedKeys(
    mergeEntries(a.jobs, b.jobs),
    deleted,
  );
  if (a.jobs || b.jobs) {
    return { ...a, ...b, jobs, syncDeletedIds: [...deleted] };
  }
  const questions = dropDeletedKeys(
    mergeEntries(a.questions, b.questions),
    deleted,
  );
  if (a.questions || b.questions) {
    return { ...a, ...b, questions, syncDeletedIds: [...deleted] };
  }
  return lastWriteWins(a, b);
}

/**
 * Opening enrichments (favorites + tags) — keyed LWW with tombstones.
 * Kept as its own document so 0.0.7 repertoire rewrites cannot wipe them.
 */
function mergeOpeningEnrichments(local: unknown, remote: unknown): unknown {
  const a = asRecord(local);
  const b = asRecord(remote);
  if (!a) return b;
  if (!b) return a;
  const deleted = deletedIdSet(a, b);
  const tags = dropDeletedKeys(mergeEntries(a.tags, b.tags), deleted);
  // File meta uses `file:<id>` tombstones in syncDeletedIds.
  const filesRaw = mergeEntries(a.files, b.files);
  const files: Record<string, unknown> = {};
  for (const [fileId, meta] of Object.entries(filesRaw)) {
    if (deleted.has(`file:${fileId}`)) continue;
    files[fileId] = meta;
  }
  // Drop tag refs that no longer exist after merge.
  const tagIds = new Set(Object.keys(tags));
  for (const [fileId, meta] of Object.entries(files)) {
    const row = asRecord(meta);
    if (!row || !Array.isArray(row.tagIds)) continue;
    const next = row.tagIds.filter(
      (id): id is string => typeof id === 'string' && tagIds.has(id),
    );
    files[fileId] = { ...row, tagIds: next.length ? next : undefined };
  }
  return {
    version: 1,
    tags,
    files,
    syncDeletedIds: [...deleted],
  };
}

/**
 * Pedagogical folder sheets — merge independent blocks when safe; otherwise
 * keep both full sheet versions under `syncConflict` (Lot 10).
 * Sheets use sections/blockIds/blocks — never a flat `body` field.
 */
function sheetContentFingerprint(sheet: Record<string, unknown>): string {
  const blocks = asRecord(sheet.blocks) ?? {};
  const sections = Array.isArray(sheet.sections) ? sheet.sections : [];
  const blockIds = Object.keys(blocks).sort();
  const parts: string[] = [];
  for (const id of blockIds) {
    const b = asRecord(blocks[id]);
    if (!b) continue;
    parts.push(
      [
        id,
        String(b.text ?? ''),
        String(asRecord(b.position)?.fen ?? ''),
        stableJson(b.reference ?? null),
        stableJson(b.link ?? null),
        String(b.updatedAt ?? ''),
      ].join('|'),
    );
  }
  for (const sec of sections) {
    const s = asRecord(sec);
    if (!s) continue;
    parts.push(
      `sec:${String(s.id)}:${String(s.kind)}:${JSON.stringify(s.blockIds ?? [])}`,
    );
  }
  return contentHash(parts.join('\n'));
}

function mergeFolderSheetPair(
  folderId: string,
  x: Record<string, unknown>,
  y: Record<string, unknown>,
): Record<string, unknown> {
  const stripConflict = (row: Record<string, unknown>) => {
    const { syncConflict: _c, ...rest } = row;
    return rest;
  };
  const left = stripConflict(x);
  const right = stripConflict(y);
  if (stableJson(left) === stableJson(right)) {
    return { ...left, ...(x.syncConflict ? { syncConflict: x.syncConflict } : {}) };
  }

  const leftBlocks = asRecord(left.blocks) ?? {};
  const rightBlocks = asRecord(right.blocks) ?? {};
  const leftIds = new Set(Object.keys(leftBlocks));
  const rightIds = new Set(Object.keys(rightBlocks));
  const overlap = [...leftIds].filter((id) => rightIds.has(id));
  let incompatibleOverlap = false;
  for (const id of overlap) {
    const a = asRecord(leftBlocks[id]);
    const b = asRecord(rightBlocks[id]);
    if (!a || !b) continue;
    if (stableJson(a) !== stableJson(b)) {
      // Same block id, different content → conflict unless timestamps allow LWW
      // on an identical fingerprint of pedagogical payload.
      const aCore = {
        text: a.text,
        position: a.position,
        reference: a.reference,
        link: a.link,
      };
      const bCore = {
        text: b.text,
        position: b.position,
        reference: b.reference,
        link: b.link,
      };
      if (stableJson(aCore) !== stableJson(bCore)) {
        incompatibleOverlap = true;
        break;
      }
    }
  }

  const at = String(left.updatedAt ?? '');
  const bt = String(right.updatedAt ?? '');
  const preferLeft = at > bt || (at === bt && stableJson(left) >= stableJson(right));

  if (!incompatibleOverlap) {
    // Independent blocks: union blocks + sections (LWW section order by updatedAt sheet).
    const blocks: Record<string, unknown> = { ...rightBlocks, ...leftBlocks };
    for (const id of overlap) {
      const a = asRecord(leftBlocks[id])!;
      const b = asRecord(rightBlocks[id])!;
      const aAt = String(a.updatedAt ?? '');
      const bAt = String(b.updatedAt ?? '');
      blocks[id] = aAt >= bAt ? a : b;
    }
    const base = preferLeft ? left : right;
    const other = preferLeft ? right : left;
    const baseSections = Array.isArray(base.sections) ? [...base.sections] : [];
    const otherSections = Array.isArray(other.sections) ? other.sections : [];
    const sectionById = new Map<string, Record<string, unknown>>();
    for (const sec of [...otherSections, ...baseSections]) {
      const s = asRecord(sec);
      if (!s || typeof s.id !== 'string') continue;
      const prev = sectionById.get(s.id);
      if (!prev) {
        sectionById.set(s.id, s);
        continue;
      }
      const ids = [
        ...new Set([
          ...(Array.isArray(prev.blockIds) ? prev.blockIds : []),
          ...(Array.isArray(s.blockIds) ? s.blockIds : []),
        ]),
      ].filter((id): id is string => typeof id === 'string' && id in blocks);
      sectionById.set(s.id, { ...prev, ...s, blockIds: ids });
    }
    return {
      ...base,
      folderId,
      blocks,
      sections: [...sectionById.values()],
      updatedAt: newerIso(at, bt),
    };
  }

  const winner = preferLeft ? left : right;
  const loser = preferLeft ? right : left;
  const prior = asRecord(x.syncConflict) ?? asRecord(y.syncConflict);
  return {
    ...winner,
    folderId,
    updatedAt: newerIso(at, bt),
    syncConflict: {
      id:
        typeof prior?.id === 'string'
          ? prior.id
          : `sheet-${folderId}-${sheetContentFingerprint(left).slice(0, 8)}${sheetContentFingerprint(right).slice(0, 8)}`,
      alternate: loser,
      unresolved: true,
      preservedAt: newerIso(at, bt),
    },
  };
}

function mergeOpeningFolderSheets(local: unknown, remote: unknown): unknown {
  const a = asRecord(local);
  const b = asRecord(remote);
  if (!a) return b;
  if (!b) return a;
  const deleted = deletedIdSet(a, b);
  const left = asRecord(a.sheets) ?? {};
  const right = asRecord(b.sheets) ?? {};
  const sheets: Record<string, unknown> = {};
  for (const folderId of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) {
    if (deleted.has(`folder:${folderId}`)) continue;
    const x = asRecord(left[folderId]);
    const y = asRecord(right[folderId]);
    if (!x || !y) {
      sheets[folderId] = left[folderId] ?? right[folderId];
      continue;
    }
    sheets[folderId] = mergeFolderSheetPair(folderId, x, y);
  }
  return {
    version: 1,
    sheets,
    syncDeletedIds: [...deleted],
  };
}

/**
 * Per-line review activation — keyed LWW on line entries + tombstones.
 * Does not merge knowledge / SRS; eligibility only.
 */
function mergeOpeningReviewLineActivation(local: unknown, remote: unknown): unknown {
  const a = asRecord(local);
  const b = asRecord(remote);
  if (!a) return b;
  if (!b) return a;
  const deleted = deletedIdSet(a, b);
  const linesRaw = mergeEntries(a.lines, b.lines);
  const lines: Record<string, unknown> = {};
  for (const [lineKey, entry] of Object.entries(linesRaw)) {
    if (deleted.has(`line:${lineKey}`)) continue;
    lines[lineKey] = entry;
  }
  const migratedAt = newerIso(
    typeof a.migratedAt === 'string' ? a.migratedAt : '',
    typeof b.migratedAt === 'string' ? b.migratedAt : '',
  );
  return {
    version: 1,
    ...(migratedAt ? { migratedAt } : {}),
    lines,
    syncDeletedIds: [...deleted],
  };
}

const PREFERENCE_META_KEYS = new Set(['preferencesOrigin', 'manualFields', 'updatedAt', 'version']);

/**
 * New account (no remote document): the caller keeps the guest document.
 * Existing account: phone defaults must not replace cloud preferences.
 * Fields the guest actually changed are copied onto the cloud document.
 * Older documents without `preferencesOrigin` stay last-write-wins.
 */
export function mergeUserPreferences(local: unknown, remote: unknown): unknown {
  const a = asRecord(local);
  const b = asRecord(remote);
  if (!a) return b;
  if (!b) return a;
  const preferLocalWifi = (row: Record<string, unknown>) => {
    const next = { ...row };
    // Device-local Wi-Fi-only flag must not be overwritten by cloud LWW (Lot 10).
    if ('syncOnWifiOnly' in a) next.syncOnWifiOnly = a.syncOnWifiOnly;
    else delete next.syncOnWifiOnly;
    return next;
  };
  if (a.preferencesOrigin !== 'device') {
    const merged = lastWriteWins(local, remote);
    const record = asRecord(merged);
    return record ? preferLocalWifi(record) : merged;
  }

  const manual = Array.isArray(a.manualFields)
    ? a.manualFields.filter(
        (key): key is string =>
          typeof key === 'string' && key.length > 0 && !PREFERENCE_META_KEYS.has(key),
      )
    : [];
  if (manual.length === 0) return preferLocalWifi({ ...b });

  const out: Record<string, unknown> = { ...b };
  for (const key of manual) {
    if (key in a) out[key] = a[key];
  }
  const remoteManual = Array.isArray(b.manualFields)
    ? b.manualFields.filter((key): key is string => typeof key === 'string' && key.length > 0)
    : [];
  out.manualFields = [...new Set([...remoteManual, ...manual])];
  if (b.preferencesOrigin === 'user' || b.preferencesOrigin === 'device') {
    out.preferencesOrigin = b.preferencesOrigin;
  }
  out.updatedAt = newerIso(
    typeof a.updatedAt === 'string' ? a.updatedAt : '',
    typeof b.updatedAt === 'string' ? b.updatedAt : '',
  );
  return preferLocalWifi(out);
}

function lastWriteWins(local: unknown, remote: unknown): unknown {
  const a = asRecord(local);
  const b = asRecord(remote);
  if (!a) return b;
  if (!b) return a;
  const aAt = typeof a.updatedAt === 'string' ? a.updatedAt : '';
  const bAt = typeof b.updatedAt === 'string' ? b.updatedAt : '';
  const winner = aAt > bAt || (aAt === bAt && stableJson(a) >= stableJson(b));
  return { ...(winner ? b : a), ...(winner ? a : b),
    ...(aAt || bAt ? { updatedAt: newerIso(aAt, bAt) } : {}) };
}

function isRecordDocumentKey(docKey: string): boolean {
  return (
    docKey === StorageKeys.openingQuizRecords.key ||
    docKey === StorageKeys.moveNamingSession60.key ||
    docKey === StorageKeys.playMoveSession60.key ||
    docKey === StorageKeys.blindMemoryRecords.key ||
    docKey === StorageKeys.puzzleStreaks.key
  );
}

function mergeHistoryList(local: unknown, remote: unknown): unknown {
  const a = asRecord(local);
  const b = asRecord(remote);
  if (!a) return b;
  if (!b) return a;
  const seen = [...((a.seen as string[]) ?? []), ...((b.seen as string[]) ?? [])];
  const unique = [...new Set(seen)].slice(-2000);
  return { ...a, ...b, seen: unique };
}

export function mergeDocumentPayload(
  docKey: string,
  localRaw: string | null,
  remoteRaw: string | null,
): string | null {
  if (!localRaw) return remoteRaw;
  if (!remoteRaw) return localRaw;
  if (documentPayloadsEqual(localRaw, remoteRaw)) return localRaw;
  const local = parseJson(localRaw);
  const remote = parseJson(remoteRaw);
  let merged: unknown;
  if (docKey === StorageKeys.puzzleHistory.key && Array.isArray(local) && Array.isArray(remote)) {
    const history = new Map<string, Record<string, unknown>>();
    for (const entry of [...local, ...remote]) {
      if (!entry || typeof entry !== 'object') continue;
      history.set(stableJson(entry), entry);
    }
    merged = [...history.values()].sort((a, b) => compareText(String(b.playedAt), String(a.playedAt))).slice(0, 200);
  } else if (docKey === StorageKeys.continueLineRecent.key) {
    const a = asRecord(local) ?? {}, b = asRecord(remote) ?? {};
    merged = Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].sort().map(key => [key, [...new Set([...(Array.isArray(a[key]) ? a[key] : []), ...(Array.isArray(b[key]) ? b[key] : [])])].sort().slice(-200)]));
  } else if (docKey === StorageKeys.repertoires.key) merged = mergeRepertoire(local, remote);
  else if (docKey === StorageKeys.gameLibrary.key) merged = mergeGameLibrary(local, remote);
  else if (docKey === StorageKeys.openingEnrichments.key) {
    merged = mergeOpeningEnrichments(local, remote);
  } else if (docKey === StorageKeys.openingFolderSheets.key) {
    merged = mergeOpeningFolderSheets(local, remote);
  } else if (docKey === StorageKeys.openingReviewLineActivation.key) {
    merged = mergeOpeningReviewLineActivation(local, remote);
  } else if (docKey === StorageKeys.openingLineMastery.key) {
    merged = mergeOpeningLineMastery(local, remote);
  } else if (docKey === WORKSPACE_GENERATION_DOC_KEY) {
    merged = mergeWorkspaceGeneration(local, remote);
  } else if (docKey === StorageKeys.openingStatsMeta.key) {
    return mergeOpeningStatsMetaPayload(localRaw, remoteRaw);
  } else if (isOpeningStatsBatchKey(docKey)) {
    const mid = docKey.slice('anychess.openingStats.batch.'.length, -3);
    const month = mid.match(/^(\d{4}-\d{2})/)?.[1] ?? '1970-01';
    return mergeOpeningStatsBatchPayload(localRaw, remoteRaw, month);
  } else if (isRepertoireBodyKey(docKey)) {
    // Opaque PGN body envelopes — keep both incompatible versions (Lot 10).
    const a = asRecord(local);
    const b = asRecord(remote);
    if (!a) merged = b;
    else if (!b) merged = a;
    else {
      const localPgn = String(a.pgnText ?? '');
      const remotePgn = String(b.pgnText ?? '');
      if (localPgn === remotePgn) {
        merged = lastWriteWins(local, remote);
      } else {
        const at = typeof a.updatedAt === 'string' ? a.updatedAt : '';
        const bt = typeof b.updatedAt === 'string' ? b.updatedAt : '';
        const preferLocal =
          at > bt || (at === bt && localPgn.length >= remotePgn.length);
        const winner = preferLocal ? a : b;
        const loser = preferLocal ? b : a;
        merged = {
          ...winner,
          syncConflict: {
            id: `pgn-${contentHash(localPgn + remotePgn).slice(0, 12)}`,
            alternatePgnText: String(loser.pgnText ?? ''),
            alternateUpdatedAt:
              typeof loser.updatedAt === 'string' ? loser.updatedAt : null,
            unresolved: true,
            preservedAt: newerIso(at, bt),
          },
        };
      }
    }
    if (merged == null) {
      const localText = typeof localRaw === 'string' ? localRaw : '';
      const remoteText = typeof remoteRaw === 'string' ? remoteRaw : '';
      return localText.length >= remoteText.length ? localRaw : remoteRaw;
    }
  } else if (
    docKey === StorageKeys.pgnCommentTranslations.key ||
    docKey === StorageKeys.pgnTranslationQueue.key ||
    docKey === StorageKeys.chessCultureFeedback.key
  ) {
    merged = mergeKeyedRecords(local, remote);
  } else if (docKey === StorageKeys.chessCultureHistory.key) {
    merged = mergeHistoryList(local, remote);
  } else if (isRecordDocumentKey(docKey)) {
    merged = mergeRecordDocument(local, remote);
  } else if (docKey === StorageKeys.userPreferences.key) {
    merged = mergeUserPreferences(local, remote);
  } else if (docKey === StorageKeys.endgameTrainingV2.key) {
    merged = mergeEndgameTrainingDocuments(local, remote, (positionId) => {
      const pos = getPositionById(positionId);
      return pos ? { fen: pos.fen, defender: pos.defender } : null;
    });
  } else if (docKey === StorageKeys.theoreticalEndgameV2.key) {
    merged = mergeTheoreticalDocuments(local, remote);
  } else if (docKey === COMMUNITY_DOWNLOADS_KEY) {
    return mergeCommunityDownloadsPayload(localRaw, remoteRaw);
  } else {
    merged = lastWriteWins(local, remote);
  }
  return merged == null ? localRaw : JSON.stringify(merged);
}

export function markDeletedIds(raw: string | null, ids: string[]): string | null {
  if (!raw || ids.length === 0) return raw;
  const parsed = asRecord(parseJson(raw));
  if (!parsed) return raw;
  const prev = new Set([...((parsed.syncDeletedIds as string[]) ?? []), ...ids]);
  return JSON.stringify({ ...parsed, syncDeletedIds: [...prev] });
}
