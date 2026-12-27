/** Ends the process abruptly at a chosen point of a sliced reconciliation. */
import { readFileSync, writeFileSync } from 'node:fs';
import { deserialize, serialize } from 'node:v8';
import { Device, USER_A } from './lot05d1Fixture.ts';
import { MemorySyncServer } from './memorySyncServer.ts';

const [, , path, space, snapshot, point] = process.argv as [string, string, string, string, string, string];
const server = new MemorySyncServer();
server.restore(deserialize(readFileSync(snapshot)));
const die = () => { writeFileSync(snapshot, serialize(server.backup())); process.exit(77); };
const base = server.transport(USER_A);
let pages = 0;
const device = new Device(path, USER_A, space, {
  ...base,
  snapshot: async (q) => { if (point === 'snapshot' && ++pages === 2) die(); return base.snapshot(q); },
  pull: async (q) => { if (point === 'catchup') die(); return base.pull(q); },
  push: async (q) => { if (point === 'push') die(); return base.push(q); },
});
await device.open();
let scans = 0;
await device.sync({
  initialPublication: 'grant', pageSize: 5, slice: { rows: 8 },
  between: async (phase) => {
    if (point === 'scan' && phase === 'scan' && ++scans === 2) die();
    if (point === phase && phase !== 'scan') die();
  },
});
throw new Error(`point ${point} not reached`);
