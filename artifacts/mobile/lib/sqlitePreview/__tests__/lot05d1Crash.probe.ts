/** Leaves the second batch in flight, without throwing through session cleanup. */
import { readFileSync, writeFileSync } from 'node:fs';
import { deserialize, serialize } from 'node:v8';
import { Device, USER_A } from './lot05d1Fixture.ts';
import { MemorySyncServer } from './memorySyncServer.ts';
import type { SyncTransport } from '../sync/remote/contract.ts';

const [, , path, space, snapshot] = process.argv;
const saved = deserialize(readFileSync(snapshot));
const server = new MemorySyncServer();
const real = saved.get(USER_A)?.localSupabase;
let transport: SyncTransport;
if (real) {
  const { signIn } = await import('./localSupabase/stack.ts');
  transport = (await signIn(real)).transport();
} else {
  server.restore(saved);
  transport = server.transport(USER_A);
}
let sent = false;
const device = new Device(path, USER_A, space, {
  ...transport,
  async push(request) {
    if (sent) process.exit(77);
    const result = await transport.push(request);
    if (!real) writeFileSync(snapshot, serialize(server.backup()));
    sent = true;
    return result;
  },
});
await device.open();
await device.sync();
throw new Error('Missing second batch');
