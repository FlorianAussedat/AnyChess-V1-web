/**
 * Compare a live publication against previously downloaded fingerprints.
 */
import { sha256Hex } from '../personalBackup/integrity.ts';
import { canonicalSha256 } from './canonicalJson.ts';
import type {
  CommunityContentDiff,
  CommunityContentDiffItem,
  CommunityDownloadProvenance,
  CommunityPublication,
  CommunityPublicationContent,
} from './types.ts';

export async function fingerprintFile(pgnText: string): Promise<string> {
  return sha256Hex(pgnText);
}

export async function fingerprintSheet(sheet: Record<string, unknown>): Promise<string> {
  return canonicalSha256(sheet);
}

export async function fingerprintFolder(name: string, side: string): Promise<string> {
  return sha256Hex(`${side}:${name}`);
}

export async function buildPublicationFingerprints(
  content: CommunityPublicationContent,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const folder of content.folders) {
    out[`folder:${folder.id}`] = await fingerprintFolder(folder.name, folder.side);
  }
  for (const file of content.files) {
    out[`file:${file.id}`] = await fingerprintFile(file.pgnText);
  }
  for (const sheet of content.sheets) {
    out[`sheet:${sheet.folderId}`] = await fingerprintSheet(sheet.sheet);
  }
  return out;
}

export async function comparePublicationContent(input: {
  publication: CommunityPublication;
  provenance: CommunityDownloadProvenance | null;
}): Promise<CommunityContentDiff> {
  const remote = await buildPublicationFingerprints(input.publication.content);
  const known = input.provenance?.knownItemFingerprints ?? {};
  const items: CommunityContentDiffItem[] = [];

  for (const folder of input.publication.content.folders) {
    const key = `folder:${folder.id}`;
    const fp = remote[key]!;
    let kind: CommunityContentDiffItem['kind'] = 'new';
    if (key in known) kind = known[key] === fp ? 'unchanged' : 'modified';
    items.push({
      contentId: key,
      kind,
      entity: 'folder',
      label: folder.name,
      folderId: folder.id,
      fingerprint: fp,
    });
  }

  for (const file of input.publication.content.files) {
    const key = `file:${file.id}`;
    const fp = remote[key]!;
    let kind: CommunityContentDiffItem['kind'] = 'new';
    if (key in known) kind = known[key] === fp ? 'unchanged' : 'modified';
    items.push({
      contentId: key,
      kind,
      entity: 'file',
      label: file.displayName ?? file.filename,
      fileId: file.id,
      folderId: file.folderId,
      fingerprint: fp,
    });
  }

  for (const sheet of input.publication.content.sheets) {
    const key = `sheet:${sheet.folderId}`;
    const fp = remote[key]!;
    let kind: CommunityContentDiffItem['kind'] = 'new';
    if (key in known) kind = known[key] === fp ? 'unchanged' : 'modified';
    items.push({
      contentId: key,
      kind,
      entity: 'sheet',
      label: `sheet:${sheet.folderId}`,
      folderId: sheet.folderId,
      fingerprint: fp,
    });
  }

  for (const key of Object.keys(known)) {
    if (key in remote) continue;
    const [entity, id] = key.split(':') as ['folder' | 'file' | 'sheet', string];
    items.push({
      contentId: key,
      kind: 'removed',
      entity: entity === 'folder' || entity === 'file' || entity === 'sheet' ? entity : 'file',
      label: id,
      folderId: entity === 'sheet' || entity === 'folder' ? id : undefined,
      fileId: entity === 'file' ? id : undefined,
    });
  }

  const localVersion = input.provenance?.latestDownloadedVersion ?? null;
  const hasPartialUpdate =
    items.some((i) => i.kind === 'new' || i.kind === 'modified' || i.kind === 'removed') ||
    (localVersion != null && input.publication.version > localVersion);

  return {
    publicationId: input.publication.id,
    remoteVersion: input.publication.version,
    localVersion,
    items,
    hasPartialUpdate,
  };
}
