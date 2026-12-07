/**
 * Save / share / pick .anychess files via existing native file helpers.
 * Android share attaches a real file URI — not gzip text in the message body.
 */
import { fileTransferRuntime } from '../files/chessFileTransfer.ts';
import { ANYCHESS_BACKUP_EXTENSION } from './types.ts';
import { utf8ByteLength } from './integrity.ts';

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

async function shareAsFileAttachment(
  name: string,
  text: string,
  mime: string,
): Promise<'shared' | 'cancelled' | 'unavailable'> {
  const runtime = fileTransferRuntime();
  try {
    const { Share, Platform } = require('react-native') as {
      Share: {
        share: (content: {
          url?: string;
          message?: string;
          title?: string;
        }) => Promise<{ action: string; dismissedAction?: string }>;
        dismissedAction: string;
      };
      Platform: { OS: string };
    };
    if (Platform.OS === 'web') return 'unavailable';
    const nativeFs = runtime.files;
    let writeAsStringAsync = nativeFs?.writeAsStringAsync;
    let deleteAsync = nativeFs?.deleteAsync;
    let base =
      (nativeFs as { cacheDirectory?: string } | null)?.cacheDirectory ??
      (nativeFs as { documentDirectory?: string } | null)?.documentDirectory ??
      null;
    try {
      const expoFs = require('expo-file-system') as {
        cacheDirectory?: string | null;
        documentDirectory?: string | null;
        writeAsStringAsync?: (
          uri: string,
          text: string,
          options: { encoding: string },
        ) => Promise<void>;
        deleteAsync?: (
          uri: string,
          options: { idempotent: boolean },
        ) => Promise<void>;
        EncodingType?: { UTF8: string };
      };
      base = base ?? expoFs.cacheDirectory ?? expoFs.documentDirectory ?? null;
      writeAsStringAsync = writeAsStringAsync ?? expoFs.writeAsStringAsync;
      deleteAsync = deleteAsync ?? expoFs.deleteAsync;
    } catch {
      /* optional */
    }
    if (!base || !writeAsStringAsync) return 'unavailable';
    const uri = `${base}${name}`;
    await writeAsStringAsync(uri, text, { encoding: 'utf8' });
    try {
      const result = await Share.share({
        url: uri,
        title: name,
        // Some Android targets require a message; keep it as the filename only
        // so the attachment remains the .anychess file, not the body payload.
        message: name,
      });
      return result.action === Share.dismissedAction ? 'cancelled' : 'shared';
    } finally {
      try {
        await deleteAsync?.(uri, { idempotent: true });
      } catch {
        /* temp cache cleanup best-effort */
      }
    }
  } catch (error) {
    if (error instanceof Error && /cancel|dismiss/i.test(error.message)) {
      return 'cancelled';
    }
    return 'unavailable';
  }
}

export async function transferPersonalBackupFile(
  action: 'file' | 'share' | 'copy',
  filename: string,
  text: string,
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
      const attached = await shareAsFileAttachment(name, text, mime);
      if (attached === 'shared') {
        return { kind: 'sharedFile', filename: name, byteSize };
      }
      if (attached === 'cancelled') return { kind: 'cancelled' };
      // Last resort: text share (not a verified disk save).
      const shared = await runtime.shareText(text);
      if (shared === 'cancelled') return { kind: 'cancelled' };
      return { kind: 'sharedText', filename: name, byteSize };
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
    created = await fs.createSAFFileAsync(
      permission.directoryUri,
      name,
      mime,
    );
    await fs.writeAsStringAsync(created, text, { encoding: 'utf8' });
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
