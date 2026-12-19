import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SqlitePreviewFs, SqlitePreviewFileStat } from './filesystem.ts';

/** Node filesystem for probe tests. Database files stay outside this directory. */
export function createNodeSqlitePreviewFs(root: string): SqlitePreviewFs {
  const pathFor = (name: string) => join(root, name);
  return {
    async exists(name) {
      try {
        await stat(pathFor(name));
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw error;
      }
    },
    async readText(name) {
      try {
        return await readFile(pathFor(name), 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    },
    async writeText(name, contents) {
      await mkdir(root, { recursive: true });
      await writeFile(pathFor(name), contents, 'utf8');
    },
    async removeSidecar(name) {
      if (name.endsWith('.db') || name.includes('sqlitepreview-guest')) {
        throw new Error('sqlitepreview_refuse_database_delete');
      }
      await rm(pathFor(name), { force: true });
    },
    async stat(name): Promise<SqlitePreviewFileStat> {
      try {
        const info = await stat(pathFor(name));
        return { present: true, bytes: info.size, readable: true, presence: 'present' };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return { present: false, bytes: null, readable: true, presence: 'absent' };
        }
        return { present: false, bytes: null, readable: false, presence: 'unknown' };
      }
    },
  };
}
