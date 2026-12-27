// Run in a child so neither catch nor finally can roll the swap back for us.
import { join } from 'node:path';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import { restoreVerifiedCloudSnapshot } from '../sqliteCloudRestoreProtocol.ts';

const [, , root, mode, owner] = process.argv;
const runtime = createNodeGenerationBackupRuntime();
const fs = runtime.fs;
const activeDb = join(root, 'live.db');
const bytes = await fs.readBytes(join(root, 'new.db'));
const write = fs.writeText;
const rename = fs.rename;
const target = join(root, 'cloud-restore.journal.json');
fs.writeText = async (path, body) => {
  if (JSON.parse(body).phase === 'active-moved') {
    if (mode === 'control') process.exit(77);
    if (mode === 'empty' || mode === 'partial' || mode.startsWith('legacy-')) {
      const legacy = mode.startsWith('legacy-');
      if (mode === 'legacy-absent') await fs.remove(target);
      else await write(legacy ? target : path, mode.endsWith('empty') ? '' : body.slice(0, 12));
      process.exit(77);
    }
  }
  await write(path, body);
};
fs.rename = async (from, to) => {
  if (to === target && (await fs.exists(activeDb + '.cloud-pre-restore'))) {
    if (mode === 'before-rename') process.exit(77);
    await rename(from, to);
    if (mode === 'after-rename') process.exit(77);
    return;
  }
  await rename(from, to);
};
await restoreVerifiedCloudSnapshot(runtime, {
  root,
  activeDb,
  bytes,
  sha256: await runtime.sha256(bytes),
  current: { owner, spaceId: 'local', generation: '1' },
  backup: { owner, spaceId: 'remote', generation: '1' },
  faults: { afterSwap: () => process.exit(77) },
});
