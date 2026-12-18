/**
 * Isolated library-sync E2E without hosted Supabase / Docker.
 * Local Postgres + loopback PostgREST-shaped RPC shim + real transferLibraryJournal.
 * Production project is never contacted.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer as createHttpServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'lib/db/package.json'));
const pg = require('pg');

const OWNER_A = 'aaaaaaaa-0000-0000-0000-000000000001';
const OWNER_B = 'bbbbbbbb-0000-0000-0000-000000000002';
const DB_NAME = `anychess_lib_e2e_${process.pid}`;

function run(cmd, args, input) {
  const result = spawnSync(cmd, args, {
    input,
    encoding: 'utf8',
    env: process.env,
  });
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')}\n${result.stderr || result.stdout}`);
  }
  return result.stdout;
}

function psql(sql) {
  return run('sudo', ['-u', 'postgres', 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-d', DB_NAME, '-c', sql]);
}

function psqlFile(rel) {
  return run('sudo', ['-u', 'postgres', 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-d', DB_NAME, '-f', path.join(root, rel)]);
}

function digest(payload) {
  return createHash('sha256').update(payload).digest('hex');
}

async function setupDb() {
  run('sudo', ['-u', 'postgres', 'createdb', DB_NAME]);
  psql(`
    do \$\$ begin
      create role anon nologin;
    exception when duplicate_object then null;
    end \$\$;
    do \$\$ begin
      create role authenticated nologin;
    exception when duplicate_object then null;
    end \$\$;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable
    as \$\$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid\$\$;
    grant usage on schema auth to authenticated, anon;
    insert into auth.users values ('${OWNER_A}'), ('${OWNER_B}');
  `);
  psqlFile('supabase/user_documents.sql');
  psqlFile('supabase/migrations-prepared/0.0.7-user-documents-revision.sql');
  psqlFile('supabase/migrations-prepared/20261218120000_library_sync_events.sql');
  for (const owner of [OWNER_A, OWNER_B]) {
    psql(`
      set role authenticated;
      select set_config('request.jwt.claim.sub', '${owner}', false);
      insert into public.user_documents (user_id, doc_key, payload)
      values ('${owner}', 'anychess.cloud.workspaceGeneration.v1', '{"generation":1}');
      reset role;
    `);
  }
}

function mapPgError(err) {
  const code = err?.code;
  if (code === '42501') return { status: 403, body: { code, message: err.message } };
  if (code === '23505') return { status: 409, body: { code, message: err.message } };
  if (code === '22023') return { status: 400, body: { code, message: err.message } };
  return { status: 500, body: { code: code ?? 'XX000', message: String(err?.message ?? err) } };
}

async function withOwnerClient(ownerId, fn) {
  const client = new pg.Client({
    host: '/var/run/postgresql',
    user: process.env.USER || 'ubuntu',
    database: DB_NAME,
  });
  await client.connect();
  try {
    await client.query('begin');
    await client.query('set local role authenticated');
    await client.query('select set_config($1, $2, true)', ['request.jwt.claim.sub', ownerId]);
    const out = await fn(client);
    await client.query('commit');
    return out;
  } catch (error) {
    try {
      await client.query('rollback');
    } catch {
      /* ignore */
    }
    throw error;
  } finally {
    await client.end();
  }
}

function startShim() {
  const server = createHttpServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method !== 'POST' || !url.pathname.startsWith('/rest/v1/rpc/')) {
        res.writeHead(404).end();
        return;
      }
      const name = url.pathname.slice('/rest/v1/rpc/'.length);
      const auth = req.headers.authorization ?? '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      if (![OWNER_A, OWNER_B].includes(token)) {
        res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ message: 'unauthorized' }));
        return;
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      const expected = body.p_expected_owner;
      if (expected !== token) {
        res.writeHead(403, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({ code: '42501', message: 'library_owner_changed' }),
        );
        return;
      }
      try {
        if (name === 'append_library_sync_events') {
          await withOwnerClient(token, (client) =>
            client.query('select public.append_library_sync_events($1::uuid, $2::bigint, $3::jsonb)', [
              expected,
              body.p_generation,
              JSON.stringify(body.p_events ?? []),
            ]),
          );
          res.writeHead(204).end();
          return;
        }
        if (name === 'pull_library_sync_events') {
          const result = await withOwnerClient(token, (client) =>
            client.query('select public.pull_library_sync_events($1::uuid, $2::bigint, $3::text) as page', [
              expected,
              body.p_generation,
              String(body.p_after ?? '0'),
            ]),
          );
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result.rows[0].page));
          return;
        }
        res.writeHead(404, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({ code: 'PGRST202', message: `Could not find the function ${name}` }),
        );
      } catch (error) {
        const mapped = mapPgError(error);
        res.writeHead(mapped.status, { 'Content-Type': 'application/json' }).end(JSON.stringify(mapped.body));
      }
    } catch (error) {
      res.writeHead(500, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({ message: String(error?.message ?? error) }),
      );
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

async function main() {
  await setupDb();
  const { server, base } = await startShim();
  process.env.EXPO_PUBLIC_SUPABASE_URL = base;
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'local-isolated-anon';
  delete process.env.EXPO_PUBLIC_APP_CLIENT;

  const { SupabaseCloudRemote } = await import(
    path.join(root, 'artifacts/mobile/lib/cloud/SupabaseCloud.ts')
  );
  const {
    ensureLibrarySyncSchema,
    replaceLibrarySyncOutbox,
    transferLibraryJournal,
    loadLibrarySyncCheckpoint,
    countLibrarySyncConflicts,
  } = await import(
    path.join(root, 'artifacts/mobile/lib/gameLibrary/sqlite/librarySyncProtocol.ts')
  );
  const { lab } = await import(
    path.join(root, 'artifacts/mobile/lib/gameLibrary/sqlite/__tests__/lab02c.ts')
  );

  const authFor = (ownerId) => ({
    token: () => ownerId,
    refreshSession: async () => false,
  });

  try {
    const deviceA = await lab(0, { owner: OWNER_A, text: null });
    const deviceB = await lab(0, { owner: OWNER_A, text: null });
    const deviceOther = await lab(0, { owner: OWNER_B, text: null });
    await ensureLibrarySyncSchema(deviceA.db);
    await ensureLibrarySyncSchema(deviceB.db);
    await ensureLibrarySyncSchema(deviceOther.db);

    const remoteA = new SupabaseCloudRemote(authFor(OWNER_A)).gameLibraryRemote(OWNER_A);
    const remoteB = new SupabaseCloudRemote(authFor(OWNER_B)).gameLibraryRemote(OWNER_B);

    const events = [];
    for (let i = 0; i < 75; i++) {
      const payload = JSON.stringify({ id: `g${i}`, moves: `1. e4 e5 ${i}` });
      events.push({
        kind: 'game',
        id: `g${i}`,
        revision: 1,
        digest: digest(payload),
        payload,
      });
    }
    await replaceLibrarySyncOutbox(deviceA.db, OWNER_A, 1, events);

    // Cross-owner push must fail (session B, expected owner A).
    await assert.rejects(
      () =>
        new SupabaseCloudRemote(authFor(OWNER_B)).gameLibraryRemote(OWNER_A).push(1, events.slice(0, 1)),
      (error) =>
        error?.name === 'CloudOperationError' ||
        /remote_permission|library_owner|403/.test(String(error?.message ?? error)),
    );

    let more = true;
    let passes = 0;
    while (more && passes < 20) {
      const page = await transferLibraryJournal({
        db: deviceA.db,
        owner: OWNER_A,
        generation: 1,
        remote: remoteA,
        assertCurrent: () => undefined,
      });
      more = page.more;
      passes += 1;
    }
    const ckA = await loadLibrarySyncCheckpoint(deviceA.db, OWNER_A, 1);
    assert.equal(ckA.uploadedCursor, '75');

    // Second device, same owner — pull until caught up.
    more = true;
    passes = 0;
    while (more && passes < 20) {
      const page = await transferLibraryJournal({
        db: deviceB.db,
        owner: OWNER_A,
        generation: 1,
        remote: remoteA,
        assertCurrent: () => undefined,
      });
      more = page.more;
      passes += 1;
    }
    const ckB = await loadLibrarySyncCheckpoint(deviceB.db, OWNER_A, 1);
    assert.equal(ckB.receivedCursor, '75');
    assert.equal(await countLibrarySyncConflicts(deviceB.db, OWNER_A, 1), 0);

    // Interrupt: fail mid-push then resume without losing checkpoint.
    const deviceC = await lab(0, { owner: OWNER_A, text: null });
    await ensureLibrarySyncSchema(deviceC.db);
    await replaceLibrarySyncOutbox(deviceC.db, OWNER_A, 1, events.slice(0, 10));
    let pushes = 0;
    const flaky = {
      async push(generation, pageEvents) {
        pushes += 1;
        if (pushes === 1) throw new Error('library_sync_offline');
        return remoteA.push(generation, pageEvents);
      },
      pull: (...args) => remoteA.pull(...args),
    };
    await assert.rejects(
      () =>
        transferLibraryJournal({
          db: deviceC.db,
          owner: OWNER_A,
          generation: 1,
          remote: flaky,
          assertCurrent: () => undefined,
        }),
      /library_sync_offline/,
    );
    assert.equal((await loadLibrarySyncCheckpoint(deviceC.db, OWNER_A, 1)).uploadedCursor, '0');
    await transferLibraryJournal({
      db: deviceC.db,
      owner: OWNER_A,
      generation: 1,
      remote: remoteA,
      assertCurrent: () => undefined,
    });

    // Other owner isolation via pull
    const empty = await remoteB.pull(1, '0');
    assert.deepEqual(empty.events, []);
    assert.equal(empty.more, false);
    void deviceOther;

    if (deviceA.db.usable) await deviceA.db.close();
    if (deviceB.db.usable) await deviceB.db.close();
    if (deviceC.db.usable) await deviceC.db.close();
    if (deviceOther.db.usable) await deviceOther.db.close();
    console.log('library-sync-isolated-e2e: OK');
  } finally {
    server.close();
    run('sudo', ['-u', 'postgres', 'dropdb', '--if-exists', DB_NAME]);
  }
}

main().catch((error) => {
  console.error(error);
  try {
    run('sudo', ['-u', 'postgres', 'dropdb', '--if-exists', DB_NAME]);
  } catch {
    /* ignore */
  }
  process.exit(1);
});
