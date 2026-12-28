/** A loopback HTTP endpoint in front of a sync transport, with real byte limits. */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SYNC_RPC, SyncTransportError, type RemoteAppId, type SyncTransport } from '../sync/remote/contract.ts';
import { createSupabaseSyncTransport } from '../sync/remote/supabaseTransport.ts';

const jwt = (body: object) => `e30.${Buffer.from(JSON.stringify(body)).toString('base64url')}.sig`;
const METHODS = new Map(Object.entries(SYNC_RPC).map(([m, rpc]) => [rpc, m as keyof SyncTransport]));

export type HttpCall = { method: keyof SyncTransport; bytes: number; request: any; status: number };

export async function httpSync(base: SyncTransport, userId: string, appId: RemoteAppId = 'preview') {
  const calls: HttpCall[] = [];
  const limits: Partial<Record<keyof SyncTransport, { request?: number; response?: number }>> = {};
  const state = { drop: null as null | ((call: HttpCall) => boolean) };
  const server = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (c) => parts.push(c));
    req.on('end', async () => {
      const body = Buffer.concat(parts);
      const method = METHODS.get(req.url!.split('/').pop()!)!;
      const request = JSON.parse(body.toString('utf8')).p_request;
      const call: HttpCall = { method, bytes: body.length, request, status: 200 };
      calls.push(call);
      const reply = (status: number, text: string) => { call.status = status; res.writeHead(status, { 'content-type': 'application/json' }); res.end(text); };
      const limit = limits[method] ?? {};
      if (limit.request !== undefined && body.length > limit.request) return reply(413, '<html>too large</html>');
      try {
        const text = JSON.stringify(await (base[method] as (q: unknown) => Promise<unknown>)(request));
        if (limit.response !== undefined && Buffer.byteLength(text) > limit.response) return reply(413, '<html>too large</html>');
        if (state.drop?.(call)) { call.status = 0; return void req.socket.destroy(); }
        reply(200, text);
      } catch (error) {
        if (error instanceof SyncTransportError) return reply(400, JSON.stringify({ code: 'P0001', message: `anychess_sync:${error.code}` }));
        reply(500, '{}');
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const token = jwt({ sub: userId, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 });
  const transport = createSupabaseSyncTransport({
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, apiKey: jwt({ role: 'anon' }), userId, appId, harness: true,
    auth: { ensureAccessToken: async () => ({ status: 'ready', token, userId }), refreshSession: async () => true, getUser: async () => ({ id: userId }) },
  });
  return {
    transport, calls, limits, state,
    of: (m: keyof SyncTransport) => calls.filter((c) => c.method === m),
    close: () => { server.closeAllConnections(); return new Promise<void>((r) => server.close(() => r())); },
  };
}
