/**
 * Save / share / pick .anychess files via existing native file helpers.
 * Android share uses expo-sharing of a real file URI. React Native Share
 * with `message` is text-only and must not be treated as a file transfer.
 */
import { fileTransferRuntime } from '../files/chessFileTransfer.ts';
import { ANYCHESS_BACKUP_EXTENSION } from './types.ts';
import { sha256Hex, utf8ByteLength } from './integrity.ts';
import { decodeAndValidateBackup } from './format.ts';

export const PERSONAL_BACKUP_FILE_SHARE_MARKER = 'personal-backup-file-share';

export type PersonalBackupFileResult =
  | { kind: 'saved'; filename: string; byteSize: number }
  | { kind: 'downloadStarted'; filename: string; byteSize: number }
  | { kind: 'sharedFile'; filename: string; byteSize: number }
  | { kind: 'sharedText'; filename: string; byteSize: number }
  | { kind: 'copied'; byteSize: number }
  | { kind: 'cancelled' }
  | { kind: 'unavailable' }
  | { kind: 'failed' }
  | { kind: 'busy' };

let busy = false;

function safeFilename(filename: string): string {
  const safe = filename
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .trim();
  return safe.toLowerCase().endsWith(ANYCHESS_BACKUP_EXTENSION)
    ? safe
    : `${safe || 'AnyChess-sauvegarde'}${ANYCHESS_BACKUP_EXTENSION}`;
}

function nativeDirs(nativeFs: unknown): {
  cacheDirectory?: string | null;
  documentDirectory?: string | null;
  readAsStringAsync?: (
    uri: string,
    options: { encoding: string },
  ) => Promise<string>;
  writeAsStringAsync?: (
    uri: string,
    text: string,
    options: { encoding: string },
  ) => Promise<void>;
} {
  return (nativeFs ?? {}) as {
    cacheDirectory?: string | null;
    documentDirectory?: string | null;
    readAsStringAsync?: (
      uri: string,
      options: { encoding: string },
    ) => Promise<string>;
    writeAsStringAsync?: (
      uri: string,
      text: string,
      options: { encoding: string },
    ) => Promise<void>;
  };
}

async function resolveShareFs(): Promise<{
  base: string;
  writeAsStringAsync: (
    uri: string,
    text: string,
    options: { encoding: string },
  ) => Promise<void>;
  readAsStringAsync: (
    uri: string,
    options: { encoding: string },
  ) => Promise<string>;
} | null> {
  const runtime = fileTransferRuntime();
  const native = nativeDirs(runtime.files);
  let writeAsStringAsync = native.writeAsStringAsync;
  let readAsStringAsync =
    runtime.files?.readAsStringAsync ?? native.readAsStringAsync;
  let base = native.cacheDirectory ?? native.documentDirectory ?? null;
  try {
    const expoFs = require('expo-file-system') as {
      cacheDirectory?: string | null;
      documentDirectory?: string | null;
      writeAsStringAsync?: (
        uri: string,
        text: string,
        options: { encoding: string },
      ) => Promise<void>;
      readAsStringAsync?: (
        uri: string,
        options: { encoding: string },
      ) => Promise<string>;
    };
    base = base ?? expoFs.cacheDirectory ?? expoFs.documentDirectory ?? null;
    writeAsStringAsync = writeAsStringAsync ?? expoFs.writeAsStringAsync;
    readAsStringAsync = readAsStringAsync ?? expoFs.readAsStringAsync;
  } catch {
    /* optional */
  }
  if (!base || !writeAsStringAsync || !readAsStringAsync) return null;
  return { base, writeAsStringAsync, readAsStringAsync };
}

let shareSerial = 0;

async function uniqueShareUri(
  base: string,
  name: string,
  text: string,
): Promise<string> {
  const decoded = await decodeAndValidateBackup(text);
  const owner = decoded.ok ? decoded.envelope.accountScope.ownerId : 'unknown';
  const backupId = decoded.ok ? decoded.envelope.backupId : 'unverified';
  const ownerTag = (await sha256Hex(owner)).slice(0, 12);
  shareSerial += 1;
  const nonce = `${Date.now().toString(36)}-${shareSerial.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${base}anychess-share-${ownerTag}-${backupId}-${nonce}-${name}`;
}

async function shareAsFileAttachment(
  name: string,
  text: string,
  mime: string,
  stillAuthorized?: () => Promise<boolean>,
): Promise<'shared' | 'cancelled' | 'unavailable' | 'failed'> {
  const runtime = fileTransferRuntime();
  if (runtime.platform === 'web') return 'unavailable';
  if (!runtime.shareFile) return 'unavailable';
  try {
    if (stillAuthorized && !(await stillAuthorized())) return 'failed';
    const fs = await resolveShareFs();
    if (!fs) return 'unavailable';
    const uri = await uniqueShareUri(fs.base, name, text);
    await fs.writeAsStringAsync(uri, text, { encoding: 'utf8' });
    if (stillAuthorized && !(await stillAuthorized())) return 'failed';
    const readBack = await fs.readAsStringAsync(uri, { encoding: 'utf8' });
    if (readBack !== text) return 'unavailable';
    const decoded = await decodeAndValidateBackup(readBack);
    if (!decoded.ok) return 'unavailable';
    if (stillAuthorized && !(await stillAuthorized())) return 'failed';
    // Keep the cache file: Android targets may read it after the sheet closes.
    return await runtime.shareFile(uri, {
      mimeType: mime,
      dialogTitle: name,
    });
  } catch (error) {
    if (error instanceof Error && /cancel|dismiss/i.test(error.message)) {
      return 'cancelled';
    }
    return 'unavailable';
  }
}

async function verifyWrittenBackup(
  uri: string,
  expected: string,
  readAsStringAsync:
    | ((uri: string, options: { encoding: string }) => Promise<string>)
    | undefined,
): Promise<boolean> {
  if (!readAsStringAsync) return false;
  const readBack = await readAsStringAsync(uri, { encoding: 'utf8' });
  if (readBack !== expected) return false;
  if (utf8ByteLength(readBack) !== utf8ByteLength(expected)) return false;
  const decoded = await decodeAndValidateBackup(readBack);
  return decoded.ok;
}

export async function transferPersonalBackupFile(
  action: 'file' | 'share' | 'copy',
  filename: string,
  text: string,
  stillAuthorized?: () => Promise<boolean>,
): Promise<PersonalBackupFileResult> {
  if (busy) return { kind: 'busy' };
  busy = true;
  let created: string | null = null;
  const runtime = fileTransferRuntime();
  const fs = runtime.files;
  const byteSize = utf8ByteLength(text);
  try {
    if (!text.trim()) return { kind: 'failed' };
    const name = safeFilename(filename);
    const mime = 'application/x-anychess-backup';

    if (action === 'copy') {
      return {
        kind: (await runtime.copyText(text)) ? 'copied' : 'unavailable',
        ...(true ? { byteSize } : {}),
      } as PersonalBackupFileResult;
    }
    if (action === 'share') {
      const attached = await shareAsFileAttachment(name, text, mime, stillAuthorized);
      if (attached === 'shared') {
        return { kind: 'sharedFile', filename: name, byteSize };
      }
      if (attached === 'cancelled') return { kind: 'cancelled' };
      // Do not fall back to RN Share text: Android then shares the filename
      // or gzip body, never a Drive-retrievable .anychess file.
      return { kind: 'unavailable' };
    }

    if (runtime.platform === 'web') {
      if (!runtime.document || !runtime.urls?.createObjectURL) {
        return { kind: 'unavailable' };
      }
      const url = runtime.urls.createObjectURL(
        new Blob([text], { type: mime }),
      );
      const a = runtime.document.createElement('a');
      try {
        a.href = url;
        a.download = name;
        runtime.document.body.appendChild(a);
        a.click();
      } finally {
        a.remove();
        setTimeout(() => runtime.urls?.revokeObjectURL(url), 1000);
      }
      // Browser download is not a verified on-disk save.
      return { kind: 'downloadStarted', filename: name, byteSize };
    }

    if (
      runtime.platform !== 'android' ||
      !fs?.requestDirectoryPermissionsAsync ||
      !fs.createSAFFileAsync ||
      !fs.writeAsStringAsync
    ) {
      return { kind: 'unavailable' };
    }
    const permission = await fs.requestDirectoryPermissionsAsync(null);
    if (!permission.granted || !permission.directoryUri) {
      return { kind: 'cancelled' };
    }
    if (stillAuthorized && !(await stillAuthorized())) {
      return { kind: 'failed' };
    }
    created = await fs.createSAFFileAsync(
      permission.directoryUri,
      name,
      mime,
    );
    if (stillAuthorized && !(await stillAuthorized())) {
      try {
        await fs.deleteAsync?.(created, { idempotent: true });
      } catch {
        /* only the file created by this transfer */
      }
      created = null;
      return { kind: 'failed' };
    }
    await fs.writeAsStringAsync(created, text, { encoding: 'utf8' });
    const verified = await verifyWrittenBackup(
      created,
      text,
      fs.readAsStringAsync,
    );
    if (!verified) {
      try {
        await fs.deleteAsync?.(created, { idempotent: true });
      } catch {
        /* never delete unrelated files */
      }
      created = null;
      return { kind: 'failed' };
    }
    if (stillAuthorized && !(await stillAuthorized())) {
      try {
        await fs.deleteAsync?.(created, { idempotent: true });
      } catch {
        /* only the file created by this transfer */
      }
      created = null;
      return { kind: 'failed' };
    }
    return { kind: 'saved', filename: name, byteSize };
  } catch (error) {
    if (created) {
      try {
        await fs?.deleteAsync?.(created, { idempotent: true });
      } catch {
        /* never delete unrelated files */
      }
    }
    if (error instanceof Error && /cancel|dismiss/i.test(error.message)) {
      return { kind: 'cancelled' };
    }
    return { kind: 'failed' };
  } finally {
    busy = false;
  }
}

export async function pickPersonalBackupFile(): Promise<
  | { ok: true; name: string; text: string; byteSize: number }
  | { ok: false; reason: 'cancelled' | 'read-error' | 'empty' | 'too-large' }
> {
  try {
    const DocumentPicker = await import('expo-document-picker');
    const result = await DocumentPicker.getDocumentAsync({
      type: [
        '*/*',
        'application/octet-stream',
        'application/json',
        'text/plain',
        'application/x-anychess-backup',
      ],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled || !result.assets?.[0]) {
      return { ok: false, reason: 'cancelled' };
    }
    const asset = result.assets[0]!;
    const name = asset.name || `restore${ANYCHESS_BACKUP_EXTENSION}`;
    if (
      typeof asset.size === 'number' &&
      asset.size > 48 * 1024 * 1024
    ) {
      return { ok: false, reason: 'too-large' };
    }
    let text = '';
    if (typeof asset.file?.text === 'function') {
      text = await asset.file.text();
    } else if (asset.uri) {
      const runtime = fileTransferRuntime();
      if (!runtime.files?.readAsStringAsync) {
        return { ok: false, reason: 'read-error' };
      }
      text = await runtime.files.readAsStringAsync(asset.uri, {
        encoding: 'utf8',
      });
    }
    if (!text.trim()) return { ok: false, reason: 'empty' };
    return { ok: true, name, text, byteSize: utf8ByteLength(text) };
  } catch {
    return { ok: false, reason: 'read-error' };
  }
}
