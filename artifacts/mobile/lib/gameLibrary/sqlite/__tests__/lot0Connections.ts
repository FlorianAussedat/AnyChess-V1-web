/**
 * Node test connection factory for the rehearsal corpus.
 * A file-backed session reopens SQLite and the next product open uses that
 * handle. On Node the test singleton selects memoryOverride, so this factory
 * publishes each live lab handle before restore runs. It does not catch a
 * restore failure and it does not rebuild a bundle.
 */
import { setOpeningsSqliteForTests } from '../../../openingsSqlite/openingsDbSingleton.ts';

export type HandleSample = {
  id: number;
  usable: boolean;
  source: 'initial' | 'reopen';
};

type LabHandle = {
  db: { usable?: boolean };
  reopen: () => Promise<unknown>;
};

const ids = new WeakMap<object, number>();
let nextId = 0;

export function handleId(db: object) {
  const existing = ids.get(db);
  if (existing) return existing;
  const id = ++nextId;
  ids.set(db, id);
  return id;
}

export function followLabConnections(lab: LabHandle) {
  const trace: HandleSample[] = [];
  const publish = (source: HandleSample['source']) => {
    setOpeningsSqliteForTests(lab.db as never);
    trace.push({
      id: handleId(lab.db),
      usable: lab.db.usable !== false,
      source,
    });
  };
  const original = lab.reopen.bind(lab);
  lab.reopen = async () => {
    const next = await original();
    publish('reopen');
    return next;
  };
  publish('initial');
  return {
    trace,
    selector: 'memoryOverride' as const,
    nativePath: false,
  };
}
