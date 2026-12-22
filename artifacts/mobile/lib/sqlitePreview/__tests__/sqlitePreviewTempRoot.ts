/**
 * Remove a temporary SQLite preview directory after handles are closed.
 * WAL and SHM files can reappear while a late close finishes, which makes a
 * single recursive removal fail with ENOTEMPTY.
 */
import { rm } from 'node:fs/promises';

export async function removeSqlitePreviewTempRoot(root: string): Promise<void> {
  let last: unknown;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      await rm(root, { recursive: true, force: true });
      return;
    } catch (error) {
      last = error;
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOTEMPTY' && code !== 'EBUSY' && code !== 'EPERM') throw error;
      await new Promise((resolve) => setTimeout(resolve, 15 * (attempt + 1)));
    }
  }
  throw last;
}
