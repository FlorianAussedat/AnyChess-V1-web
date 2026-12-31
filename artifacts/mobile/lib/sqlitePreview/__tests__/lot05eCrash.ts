import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { resolveConflict, type ResolveConflictInput } from '../sync/conflictResolution.ts';

const [path, phase, data] = process.argv.slice(2);
const db = NodeOpeningsSqlDatabase.open(path!);
const transaction = db.withTransaction.bind(db);
db.withTransaction = fn => transaction(async tx => {
  const result = await fn(tx);
  if (phase === 'before') process.kill(process.pid, 'SIGKILL');
  return result;
});
await resolveConflict(db, JSON.parse(data!) as ResolveConflictInput);
if (phase === 'after') process.kill(process.pid, 'SIGKILL');
