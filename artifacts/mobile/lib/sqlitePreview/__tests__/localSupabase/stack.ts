/**
 * Access to the disposable local Supabase stack started by scripts/lot05d2a/local-supabase.sh.
 * Administrative SQL is used only to inspect state and to inject incidents.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SupabaseCloudAuth } from '../../../cloud/SupabaseCloud.ts';
import type { CloudSession } from '../../../cloud/types.ts';
import { SYNC_RPC, type RemoteAppId, type RemoteEntity, type SyncTransport } from '../../sync/remote/contract.ts';
import { createSupabaseSyncTransport, loopbackOrigin, type SupabaseSyncExchange, type SupabaseSyncTransportOptions } from '../../sync/remote/supabaseTransport.ts';

type StackEnv = { project: string; nonce: string; apiUrl: string; anonKey: string; serviceKey: string; jwtSecret: string; dbContainer: string };

const PROJECT = 'anychess-lot05d2a';

function load(): StackEnv {
  const file = process.env.ANYCHESS_LOCAL_SUPABASE_ENV;
  if (!file) throw new Error('Run scripts/lot05d2a/local-supabase.sh test: ANYCHESS_LOCAL_SUPABASE_ENV is missing');
  const env = JSON.parse(readFileSync(file, 'utf8')) as StackEnv;
  if (env.project !== PROJECT || env.dbContainer !== `supabase_db_${PROJECT}`) throw new Error('Not the dedicated 05D.2A stack');
  loopbackOrigin(env.apiUrl);
  return env;
}

export const stack = load();

export const lit = (value: string) => `'${value.replace(/'/g, "''")}'`;

const psqlArgs = ['exec', '-i', '-e', 'PGOPTIONS=-c client_min_messages=warning', stack.dbContainer, 'psql', '-X', '-q', '-A', '-t', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'];

export function sql(text: string): string {
  return execFileSync('docker', psqlArgs, { input: text, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 }).trim();
}

export function rows<T = Record<string, unknown>>(query: string): T[] {
  return JSON.parse(sql(`select coalesce(json_agg(t), '[]'::json) from (${query}) t;`)) as T[];
}

if (sql('select nonce from anychess_local_stack.marker;') !== stack.nonce) throw new Error('Local stack marker mismatch');

process.env.EXPO_PUBLIC_SUPABASE_URL = stack.apiUrl;
process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = stack.anonKey;

export function docker(...args: string[]) {
  return execFileSync('docker', args, { encoding: 'utf8' });
}

export function container(service: 'db' | 'auth' | 'rest' | 'kong') {
  return `supabase_${service}_${PROJECT}`;
}

/** An independent PostgreSQL connection that stays open between statements. */
export class PgConnection {
  private readonly child: ChildProcessWithoutNullStreams;
  private buffer = '';
  private waiter: ((out: string) => void) | null = null;
  private errors = '';

  constructor() {
    this.child = spawn('docker', ['exec', '-i', stack.dbContainer, 'psql', '-X', '-q', '-A', '-t', '-U', 'postgres', '-d', 'postgres']);
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      const at = this.buffer.indexOf('__done__\n');
      if (at >= 0 && this.waiter) {
        const out = this.buffer.slice(0, at).trim();
        this.buffer = this.buffer.slice(at + 9);
        const w = this.waiter;
        this.waiter = null;
        w(out);
      }
    });
    this.child.stderr.on('data', (chunk) => (this.errors += chunk));
  }

  async run(text: string): Promise<string> {
    this.errors = '';
    const out = await new Promise<string>((resolve) => {
      this.waiter = resolve;
      this.child.stdin.write(`${text}\n\\echo :LAST_ERROR_SQLSTATE :ERROR\n\\echo __done__\n`);
    });
    const lines = out.split('\n');
    const status = lines.pop()!;
    if (status.endsWith('true')) throw new Error(`${status} ${this.errors.trim()}`);
    return lines.join('\n');
  }

  /** Runs one RPC as an authenticated user inside the current transaction. */
  async rpc<T>(user: string, method: keyof SyncTransport, request: unknown): Promise<T> {
    const claims = JSON.stringify({ sub: user, role: 'authenticated' });
    await this.run(`select set_config('request.jwt.claims', ${lit(claims)}, true);`);
    await this.run('set local role authenticated;');
    const out = await this.run(`select public.${SYNC_RPC[method]}(${lit(JSON.stringify(request))}::jsonb);`);
    await this.run('reset role;');
    return JSON.parse(out) as T;
  }

  close() {
    this.child.stdin.end();
  }
}

export async function until(check: () => boolean | Promise<boolean>, what: string, timeoutMs = 20_000) {
  const end = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

export function waitingLocks(): number {
  return Number(sql(`select count(*) from pg_stat_activity where usename = 'authenticator' and wait_event_type = 'Lock';`));
}

export function resetSpaces() {
  sql('delete from anychess_sync.spaces;');
}

export type SpaceRow = { space_epoch: string; head: number; floor: number; live_count: number; bytes_used: number; quota_bytes: number; receipts: number };

export function space(user: string, app: RemoteAppId = 'preview'): SpaceRow | undefined {
  return rows<SpaceRow>(
    `select s.space_epoch, s.head, s.floor, s.live_count, s.bytes_used, s.quota_bytes,
       (select count(*) from anychess_sync.receipts r where r.user_id = s.user_id and r.app_id = s.app_id) as receipts
     from anychess_sync.spaces s where s.user_id = ${lit(user)} and s.app_id = ${lit(app)}`,
  )[0];
}

export function entities(user: string, app: RemoteAppId = 'preview'): RemoteEntity[] {
  return rows<{ e: RemoteEntity }>(
    `select anychess_sync.entity_json(e) as e from anychess_sync.entities e where user_id = ${lit(user)} and app_id = ${lit(app)} order by change_seq`,
  ).map((r) => r.e);
}

export function entity(user: string, kind: string, id: string, app: RemoteAppId = 'preview'): RemoteEntity | null {
  return rows<{ e: RemoteEntity }>(
    `select anychess_sync.entity_json(e) as e from anychess_sync.entities e where user_id = ${lit(user)} and app_id = ${lit(app)} and entity_kind = ${lit(kind)} and entity_id = ${lit(id)}`,
  )[0]?.e ?? null;
}

export function setQuota(user: string, bytes: number, app: RemoteAppId = 'preview') {
  sql(`update anychess_sync.spaces set quota_bytes = ${Math.floor(bytes)} where user_id = ${lit(user)} and app_id = ${lit(app)};`);
}

export async function rawHttp(path: string, init: { token?: string; body?: unknown; headers?: Record<string, string>; method?: string } = {}) {
  const response = await fetch(`${stack.apiUrl}${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    redirect: 'error',
    headers: { apikey: stack.anonKey, Authorization: `Bearer ${init.token ?? stack.anonKey}`, 'Content-Type': 'application/json', ...init.headers },
    body: init.body === undefined ? undefined : typeof init.body === 'string' ? init.body : JSON.stringify(init.body),
  });
  const text = await response.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non JSON */
  }
  return { status: response.status, text, json };
}

export function rawRpc(method: keyof SyncTransport, token: string, request: unknown) {
  return rawHttp(`/rest/v1/rpc/${SYNC_RPC[method]}`, { token, body: { p_request: request } });
}

/** A token signed with the local stack secret, used to present expired sessions. */
export function localToken(user: string, expiresInSeconds: number, extra: Record<string, unknown> = {}) {
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const head = `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc({ sub: user, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + expiresInSeconds, ...extra })}`;
  return `${head}.${createHmac('sha256', stack.jwtSecret).update(head).digest('base64url')}`;
}

export type Account = { id: string; email: string; password: string };

/** A signed-in installation using the application's own Supabase auth client. */
export class Session {
  auth: SupabaseCloudAuth;
  saved: CloudSession | null = null;
  readonly account: Account;

  constructor(account: Account) {
    this.account = account;
    this.auth = this.client();
  }

  private client() {
    return new SupabaseCloudAuth({ load: async () => this.saved, save: async (s) => void (this.saved = s) });
  }

  async signIn() {
    const result = await this.auth.signIn(this.account.email, this.account.password);
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.user.id, this.account.id);
    return this;
  }

  /** Restores a persisted session, as the application does at launch. */
  async hydrate(saved: CloudSession) {
    this.saved = saved;
    this.auth = this.client();
    await this.auth.hydrate();
  }

  transport(extra: Partial<SupabaseSyncTransportOptions> = {}): SyncTransport {
    return createSupabaseSyncTransport({
      url: stack.apiUrl, apiKey: stack.anonKey, auth: this.auth, userId: this.account.id, appId: 'preview', harness: true, ...extra,
    });
  }
}

export async function createAccount(id?: string): Promise<Account> {
  const email = `lot05d2a-${randomUUID()}@example.test`;
  const password = `Fixture-${randomUUID()}`;
  if (id) {
    sql(`delete from auth.users where id = ${lit(id)};`);
    const created = await rawHttp('/auth/v1/admin/users', {
      token: stack.serviceKey, headers: { apikey: stack.serviceKey }, body: { id, email, password, email_confirm: true },
    });
    assert.equal(created.status, 200, created.text);
    assert.equal(created.json.id, id);
    return { id, email, password };
  }
  const created = await rawHttp('/auth/v1/signup', { body: { email, password } });
  assert.equal(created.status, 200, created.text);
  return { id: created.json.user.id, email, password };
}

export async function signIn(account: Account) {
  return new Session(account).signIn();
}

export function deleteAccount(account: Account) {
  sql(`delete from auth.users where id = ${lit(account.id)};`);
}

export type ProxyFault =
  | { kind: 'drop-before' }
  | { kind: 'drop-after' }
  | { kind: 'truncate' }
  | { kind: 'hang-before' }
  | { kind: 'hang-after' }
  | { kind: 'status'; status: number; body?: string; headers?: Record<string, string> }
  | { kind: 'body'; body: string }
  | { kind: 'before'; run: () => Promise<void> }
  | { kind: 'after'; run: () => Promise<void> };

/** A loopback HTTP relay in front of the stack that injects real network incidents. */
export class FaultProxy {
  url = '';
  offline = false;
  readonly seen: string[] = [];
  private faults: Array<{ rpc: string; fault: ProxyFault }> = [];
  private server!: Server;

  static async start() {
    const proxy = new FaultProxy();
    const target = new URL(stack.apiUrl);
    proxy.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', async () => {
        const rpc = (req.url ?? '').split('/').pop()!;
        proxy.seen.push(rpc);
        if (proxy.offline) return void req.socket.destroy();
        const index = proxy.faults.findIndex((f) => f.rpc === rpc);
        const fault = index >= 0 ? proxy.faults.splice(index, 1)[0]!.fault : null;
        if (fault?.kind === 'drop-before') return void req.socket.destroy();
        if (fault?.kind === 'hang-before') return;
        if (fault?.kind === 'status') {
          res.writeHead(fault.status, { 'content-type': 'application/json', ...fault.headers });
          return void res.end(fault.body ?? '{}');
        }
        if (fault?.kind === 'before') await fault.run();
        const upstream = httpRequest({ host: target.hostname, port: target.port, path: req.url, method: req.method, headers: req.headers }, (up) => {
          const out: Buffer[] = [];
          up.on('data', (c) => out.push(c));
          up.on('end', async () => {
            const body = Buffer.concat(out);
            if (fault?.kind === 'drop-after') return void req.socket.destroy();
            if (fault?.kind === 'hang-after') return;
            if (fault?.kind === 'after') await fault.run();
            if (fault?.kind === 'truncate') {
              res.writeHead(up.statusCode!, { 'content-type': 'application/json', 'content-length': body.length });
              res.write(body.subarray(0, Math.floor(body.length / 2)), () => req.socket.destroy());
              return;
            }
            if (fault?.kind === 'body') {
              res.writeHead(200, { 'content-type': 'application/json' });
              return void res.end(fault.body);
            }
            const headers = { ...up.headers };
            delete headers['transfer-encoding'];
            delete headers['content-length'];
            res.writeHead(up.statusCode!, headers);
            res.end(body);
          });
        });
        upstream.on('error', () => req.socket.destroy());
        upstream.end(Buffer.concat(chunks));
      });
    });
    await new Promise<void>((r) => proxy.server.listen(0, '127.0.0.1', r));
    proxy.url = `http://127.0.0.1:${(proxy.server.address() as AddressInfo).port}`;
    return proxy;
  }

  fault(method: keyof SyncTransport, fault: ProxyFault) {
    this.faults.push({ rpc: SYNC_RPC[method], fault });
  }

  get pendingFaults() {
    return this.faults.length;
  }

  async close() {
    this.server.closeAllConnections();
    await new Promise((r) => this.server.close(r));
  }
}

export function meter() {
  const m = {
    calls: [] as SupabaseSyncExchange[],
    observe: (e: SupabaseSyncExchange) => void m.calls.push(e),
    reset: () => void (m.calls.length = 0),
    get requests() { return m.calls.length; },
    get up() { return m.calls.reduce((n, c) => n + c.requestBytes, 0); },
    get down() { return m.calls.reduce((n, c) => n + c.responseBytes, 0); },
  };
  return m;
}

const TABLES = ['spaces', 'installations', 'entities', 'receipts', 'anchors', 'versions', 'blobs'];

/** Copies one account's server rows, as a database backup would. */
export function backupSpace(user: string) {
  const name = `bk_${user.replace(/-/g, '')}`;
  sql(`drop schema if exists ${name} cascade; create schema ${name};` + TABLES.map((t) => `create table ${name}.${t} as select * from anychess_sync.${t} where user_id = ${lit(user)};`).join(''));
  return () => {
    sql(`begin; delete from anychess_sync.spaces where user_id = ${lit(user)};` + TABLES.map((t) => `insert into anychess_sync.${t} select * from ${name}.${t};`).join('') + `drop schema ${name} cascade; commit;`);
  };
}
