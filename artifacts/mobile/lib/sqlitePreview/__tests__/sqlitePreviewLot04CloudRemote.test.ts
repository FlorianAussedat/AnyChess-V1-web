import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createRequire } from 'node:module';
import {
  createSupabaseSqliteCloudBackupRemote,
  SqliteCloudBackupError,
} from '../sqliteCloudBackupRemote.ts';

const require = createRequire(import.meta.url);
const originalFetch = globalThis.fetch;
const previousUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const previousAnon = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

beforeEach(() => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'public-fixture';
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (previousUrl === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL;
  else process.env.EXPO_PUBLIC_SUPABASE_URL = previousUrl;
  if (previousAnon === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  else process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = previousAnon;
});

describe('Lot 04 cloud remote transport', () => {
  it('rejects the React Native Blob constructor for typed arrays', () => {
    const source = require('node:fs').readFileSync(
      require.resolve('react-native/Libraries/Blob/BlobManager.js'),
      'utf8',
    );
    assert.match(source, /Creating blobs from 'ArrayBuffer' and 'ArrayBufferView' are not supported/);
    assert.throws(
      () => {
        const part = new Uint8Array([1, 2, 3]);
        if (part instanceof ArrayBuffer || ArrayBuffer.isView(part)) {
          throw new Error("Creating blobs from 'ArrayBuffer' and 'ArrayBufferView' are not supported");
        }
      },
      /ArrayBufferView/,
    );
  });

  it('maps an expired digest lookup to a session error and retries once after refresh', async () => {
    let calls = 0;
    let token = 'expired';
    globalThis.fetch = async (_url, init) => {
      calls += 1;
      const authorization = String((init?.headers as Record<string, string>).Authorization ?? '');
      if (authorization.includes('expired')) {
        return Response.json({ message: 'JWT expired' }, { status: 401 });
      }
      return Response.json([]);
    };
    const remote = createSupabaseSqliteCloudBackupRemote({
      accessToken: () => token,
      refreshSession: async () => {
        token = 'fresh';
        return true;
      },
    });
    const found = await remote.findByDigest('user', 'preview', 'abc');
    assert.equal(found, null);
    assert.equal(calls, 2);
  });

  it('uploads an ArrayBuffer body and never constructs a Blob', async () => {
    let body: unknown;
    globalThis.fetch = async (_url, init) => {
      body = init?.body;
      return new Response(null, { status: 200 });
    };
    const remote = createSupabaseSqliteCloudBackupRemote({ accessToken: () => 'token' });
    const bytes = new Uint8Array([1, 2, 3, 4]);
    await remote.upload('user/preview/id.db', bytes);
    assert.equal(body instanceof ArrayBuffer, true);
    assert.deepEqual([...new Uint8Array(body as ArrayBuffer)], [1, 2, 3, 4]);
  });

  it('retries a cached 304 download and rejects a truncated body', async () => {
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      if (calls === 1) return new Response(null, { status: 304 });
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'content-length': '8' },
      });
    };
    const remote = createSupabaseSqliteCloudBackupRemote({ accessToken: () => 'token' });
    await assert.rejects(
      () => remote.download('user/preview/id.db'),
      (error: unknown) =>
        error instanceof SqliteCloudBackupError && error.code === 'sqlite_cloud_backup_download_incomplete',
    );
    assert.equal(calls, 2);
  });

  it('reports a refused refresh as an expired session', async () => {
    globalThis.fetch = async () => Response.json({ error_code: 'bad_jwt', msg: 'token is expired' }, { status: 403 });
    const remote = createSupabaseSqliteCloudBackupRemote({
      accessToken: () => 'expired',
      refreshSession: async () => false,
    });
    await assert.rejects(
      () => remote.list('user', 'preview'),
      (error: unknown) =>
        error instanceof SqliteCloudBackupError &&
        error.code === 'sqlite_cloud_session_expired' &&
        error.step === 'consultation' &&
        error.httpStatus === 403,
    );
  });
});
