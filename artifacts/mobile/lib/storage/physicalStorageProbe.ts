/**
 * Read-only file-size probe for native databases.
 * Does not open SQLite, checkpoint WAL, or change journal mode.
 * Page counts stay unavailable unless a separate read-only inspector is injected.
 */
import {
  fileTransferRuntime,
  type FileTransferRuntime,
} from '../files/chessFileTransfer.ts';

export type FileSizeProbeResult = {
  status: 'measured' | 'unavailable';
  fileBytes?: number;
  walBytes?: number;
  shmBytes?: number;
  journalBytes?: number;
};

function siblingDatabases(documentDirectory: string): string | null {
  const trimmed = documentDirectory.endsWith('/')
    ? documentDirectory.slice(0, -1)
    : documentDirectory;
  const slash = trimmed.lastIndexOf('/');
  if (slash < 0) return null;
  return `${trimmed.slice(0, slash)}/databases/`;
}

async function sizeOf(
  getInfoAsync: (uri: string) => Promise<{ exists: boolean; size?: number }>,
  uri: string,
): Promise<number | undefined> {
  try {
    const info = await getInfoAsync(uri);
    return info.exists ? info.size : undefined;
  } catch {
    return undefined;
  }
}

export async function probeNativeStorageFiles(): Promise<{
  asyncStorage: FileSizeProbeResult & {
    pageSize?: number;
    pageCount?: number;
    freelistCount?: number;
    maxPageCount?: number;
    journalMode?: string;
    quickCheck?: string;
    effectiveQuotaBytes?: number | null;
  };
  openingsDb: FileSizeProbeResult;
}> {
  const unavailable = {
    asyncStorage: { status: 'unavailable' as const },
    openingsDb: { status: 'unavailable' as const },
  };
  let runtime: FileTransferRuntime | null = null;
  try {
    runtime = fileTransferRuntime();
  } catch {
    runtime = null;
  }
  const native = (runtime?.files ?? null) as
    | (NonNullable<FileTransferRuntime['files']> & {
        documentDirectory?: string | null;
        getInfoAsync?: (
          uri: string,
        ) => Promise<{ exists: boolean; size?: number }>;
      })
    | null;
  let documentDirectory = native?.documentDirectory ?? null;
  let getInfoAsync = native?.getInfoAsync;
  try {
    const expoFs = require('expo-file-system') as {
      documentDirectory?: string | null;
      getInfoAsync?: (
        uri: string,
      ) => Promise<{ exists: boolean; size?: number }>;
    };
    documentDirectory = documentDirectory ?? expoFs.documentDirectory ?? null;
    getInfoAsync = getInfoAsync ?? expoFs.getInfoAsync;
  } catch {
    /* optional native fs */
  }
  if (!documentDirectory || !getInfoAsync) return unavailable;
  const databases = siblingDatabases(documentDirectory);
  if (!databases) return unavailable;

  const rk = await sizeOf(getInfoAsync, `${databases}RKStorage`);
  const rkWal = await sizeOf(getInfoAsync, `${databases}RKStorage-wal`);
  const rkShm = await sizeOf(getInfoAsync, `${databases}RKStorage-shm`);
  const rkJournal = await sizeOf(getInfoAsync, `${databases}RKStorage-journal`);
  const openings = await sizeOf(getInfoAsync, `${databases}anychess_openings_v1.db`);
  const openingsWal = await sizeOf(
    getInfoAsync,
    `${databases}anychess_openings_v1.db-wal`,
  );

  return {
    asyncStorage:
      rk == null
        ? { status: 'unavailable' }
        : {
            status: 'measured',
            fileBytes: rk,
            walBytes: rkWal,
            shmBytes: rkShm,
            journalBytes: rkJournal,
            effectiveQuotaBytes: null,
          },
    openingsDb:
      openings == null
        ? { status: 'unavailable' }
        : { status: 'measured', fileBytes: openings, walBytes: openingsWal },
  };
}
