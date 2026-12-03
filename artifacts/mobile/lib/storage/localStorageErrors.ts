/**
 * Map storage / cloud operation errors to user-facing copy keys.
 * Never surface raw kinds like `local_quota` in the UI.
 */
import { CloudOperationError, classifyCloudError } from '../cloud/diagnostics.ts';
import type { MessageKey } from '../i18n/messages.ts';

function kindFromUnknown(error: unknown): string {
  if (error instanceof CloudOperationError) return error.kind;
  if (error instanceof Error) {
    const msg = error.message.trim();
    if (
      msg === 'local_quota' ||
      msg === 'local_size_limit' ||
      msg === 'local_storage' ||
      msg === 'offline'
    ) {
      return msg;
    }
  }
  return classifyCloudError(error, 'local');
}

export function localStorageErrorMessageKey(error: unknown): MessageKey {
  const kind = kindFromUnknown(error);
  if (kind === 'local_quota') return 'cloud.errorLocalQuota';
  if (kind === 'local_size_limit') return 'cloud.errorLocalSize';
  if (kind === 'offline') return 'cloud.errorOffline';
  return 'cloud.errorLocalStorage';
}

export function isLocalStorageCapacityError(error: unknown): boolean {
  const kind = kindFromUnknown(error);
  return kind === 'local_quota' || kind === 'local_size_limit';
}
