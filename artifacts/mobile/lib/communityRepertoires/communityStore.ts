import { isSupabaseConfigured } from '../cloud/supabaseConfig.ts';
import { getActiveCloudEngine } from '../cloud/cloudStore.ts';
import type { CommunityRemote } from './types.ts';
import { MemoryCommunityRemote } from './MemoryCommunityRemote.ts';
import { SupabaseCommunityRemote } from './SupabaseCommunityRemote.ts';

let remote: CommunityRemote | null = null;
let forceMemory = false;

/**
 * Active community remote.
 * - Production with Supabase configured → SupabaseCommunityRemote (never seeds fake pubs).
 * - Tests / explicit demos → MemoryCommunityRemote only.
 */
export function getCommunityRemote(): CommunityRemote {
  if (remote) return remote;
  if (forceMemory || !isSupabaseConfigured()) {
    remote = new MemoryCommunityRemote();
    return remote;
  }
  const engine = getActiveCloudEngine();
  remote = new SupabaseCommunityRemote({
    token: () => engine.getAccessToken(),
    refreshSession: () => engine.refreshAccessToken(),
  });
  return remote;
}

export function setCommunityRemoteForTests(next: CommunityRemote | null): void {
  remote = next;
  forceMemory = next instanceof MemoryCommunityRemote;
}

/** Force Memory remote for an explicitly identified demo session (never the default catalog). */
export function useMemoryCommunityRemoteForDemo(): MemoryCommunityRemote {
  const mem = new MemoryCommunityRemote();
  remote = mem;
  forceMemory = true;
  return mem;
}

export function resetCommunityRemote(): void {
  remote = null;
  forceMemory = false;
}

/**
 * @deprecated Real catalog must not seed fake publications.
 * Kept for explicit demo tooling / tests that call seedDemoCommunityCatalog.
 */
export function ensureDemoCommunityCatalog(): MemoryCommunityRemote {
  const current = getCommunityRemote();
  if (current instanceof MemoryCommunityRemote) return current;
  return useMemoryCommunityRemoteForDemo();
}
