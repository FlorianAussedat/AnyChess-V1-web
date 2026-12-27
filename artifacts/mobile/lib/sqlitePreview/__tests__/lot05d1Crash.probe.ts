/** Leaves the second batch in flight, without throwing through session cleanup. */
import { readFileSync, writeFileSync } from 'node:fs';
import { deserialize, serialize } from 'node:v8';
import { Device, USER_A } from './lot05d1Fixture.ts';
import { MemorySyncServer } from './memorySyncServer.ts';

const [, , path, space, snapshot] = process.argv;
const server = new MemorySyncServer();
server.restore(deserialize(readFileSync(snapshot)));
const transport = server.transport(USER_A);
let sent = false;
const device = new Device(path, USER_A, space, {
  ...transport,
  async push(request) {
    if (sent) process.exit(77);
    const result = await transport.push(request);
    writeFileSync(snapshot, serialize(server.backup()));
    sent = true;
    return result;
  },
});
await device.open();
await device.sync();
throw new Error('Missing second batch');
