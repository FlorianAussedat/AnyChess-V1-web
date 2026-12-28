/** Child process that dies while a push is in flight, before or after the server committed it. */
import { NodeOpeningsSqlDatabase } from '../../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { openAccountSpace } from '../../accountSpace.ts';
import { ownerIdFromSupabaseUser } from '../../remoteOwner.ts';
import { LibrarySyncClient } from '../../sync/remote/libraryClient.ts';
import { signIn } from './stack.ts';

const [, , path, account, when] = process.argv;
const session = await signIn(JSON.parse(account!));
const owner = ownerIdFromSupabaseUser(session.account.id);
const db = NodeOpeningsSqlDatabase.open(path!);
await openAccountSpace(db, owner);
const real = session.transport();
const client = new LibrarySyncClient({
  db, ownerId: owner,
  transport: {
    ...real,
    push: async (r) => {
      if (when === 'after') await real.push(r);
      process.exit(77);
    },
  },
});
await client.sync();
throw new Error('no push');
