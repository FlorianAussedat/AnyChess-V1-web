/**
 * Save / share / pick .anychess files via existing native file helpers.
 */
import { fileTransferRuntime } from '../files/chessFileTransfer.ts';
import { ANYCHESS_BACKUP_EXTENSION } from './types.ts';

export type PersonalBackupFileResult =
  | { kind: 'saved'; filename: string }
  | { kind: 'downloadStarted'; filename: string }
  | { kind: 'sharedText' }
  | { kind: 'copied' }
  | { kind: 'cancelled' }
  | { kind: 'unavailable' }
  | { kind: 'failed' }
  | { kind: 'busy' };

let busy = false;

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
  try {
    if (!text.trim()) return { kind: 'failed' };
    const safe = filename
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
      .trim();
    const name = safe.toLowerCase().endsWith(ANYCHESS_BACKUP_EXTENSION)
      ? safe
      : `${safe || 'AnyChess-sauvegarde'}${ANYCHESS_BACKUP_EXTENSION}`;
    const mime = 'application/x-anychess-backup';

    if (action === 'copy') {
      return {
        kind: (await runtime.copyText(text)) ? 'copied' : 'unavailable',
      };
    }
    if (action === 'share') {
      return {
        kind:
          (await runtime.shareText(text)) === 'cancelled'
            ? 'cancelled'
            : 'sharedText',
      };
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
      return { kind: 'downloadStarted', filename: name };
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
    return { kind: 'saved', filename: name };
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
  | { ok: true; name: string; text: string }
  | { ok: false; reason: 'cancelled' | 'read-error' | 'empty' }
> {
  try {
    const DocumentPicker = await import('expo-document-picker');
    const result = await DocumentPicker.getDocumentAsync({
      type: ['*/*', 'application/octet-stream', 'application/json', 'text/plain'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled || !result.assets?.[0]) {
      return { ok: false, reason: 'cancelled' };
    }
    const asset = result.assets[0]!;
    const name = asset.name || `restore${ANYCHESS_BACKUP_EXTENSION}`;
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
    return { ok: true, name, text };
  } catch {
    return { ok: false, reason: 'read-error' };
  }
}
