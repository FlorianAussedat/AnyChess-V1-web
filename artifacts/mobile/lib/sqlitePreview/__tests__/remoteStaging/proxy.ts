import { observedResponse } from './report.ts';
/** Client-side relay in front of the staging origin. Faults stay local to the test process. */
import { createServer, request as httpRequest, type Server } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { AddressInfo } from 'node:net';

export type ProxyFault =
  | { kind: 'drop-before' }
  | { kind: 'drop-after' }
  | { kind: 'hang-before' }
  | { kind: 'status'; status: number; body?: string; headers?: Record<string, string> };

export class StagingFaultProxy {
  url = '';
  offline = false;
  readonly seen: string[] = [];
  requests = 0;
  bytesOut = 0;
  bytesIn = 0;
  private faults: Array<{ rpc: string; fault: ProxyFault }> = [];
  private server!: Server;
  private readonly target: URL;

  constructor(origin: string) {
    this.target = new URL(origin);
  }

  inject(rpc: string, fault: ProxyFault) {
    this.faults.push({ rpc, fault });
  }

  async start() {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const rpc = (req.url ?? '').split('/').pop()!;
        this.seen.push(rpc);
        this.requests += 1;
        this.bytesOut += Buffer.concat(chunks).byteLength;
        if (this.offline) return void req.socket.destroy();
        const index = this.faults.findIndex((f) => f.rpc === rpc);
        const fault = index >= 0 ? this.faults.splice(index, 1)[0]!.fault : null;
        if (fault?.kind === 'drop-before' || fault?.kind === 'hang-before') {
          if (fault.kind === 'drop-before') req.socket.destroy();
          return;
        }
        if (fault?.kind === 'status') {
          res.writeHead(fault.status, { 'content-type': 'application/json', ...fault.headers });
          return void res.end(fault.body ?? '{}');
        }
        const send = this.target.protocol === 'https:' ? httpsRequest : httpRequest;
        const upstream = send({
          hostname: this.target.hostname,
          port: this.target.port || (this.target.protocol === 'https:' ? 443 : 80),
          path: req.url,
          method: req.method,
          headers: { ...req.headers, host: this.target.host },
        }, (up) => {
          const out: Buffer[] = [];
          up.on('data', (c) => out.push(c));
          up.on('end', () => {
            const body = Buffer.concat(out);
            this.bytesIn += body.byteLength;
            if (fault?.kind === 'drop-after') return void req.socket.destroy();
            const headers = { ...up.headers };
            delete headers['transfer-encoding'];
            delete headers['content-length'];
            if (up.statusCode === 200 && this.target.origin === 'https://ovpjzkkqoecqrrvxpygf.supabase.co') observedResponse();
            res.writeHead(up.statusCode ?? 502, headers);
            res.end(body);
          });
        });
        upstream.on('error', () => req.socket.destroy());
        upstream.end(Buffer.concat(chunks));
      });
    });
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  async waitFor(rpc: string, timeoutMs = 5000) {
    const start = Date.now();
    while (!this.seen.includes(rpc)) {
      if (Date.now() - start > timeoutMs) throw new Error(`proxy did not see ${rpc}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  abortPending() {
    this.server.closeAllConnections();
  }

  close() {
    this.server.closeAllConnections();
    return new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}
