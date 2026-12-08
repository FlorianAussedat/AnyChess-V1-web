import { isSupabaseConfigured } from '../cloud/supabaseConfig.ts';
import { getActiveCloudEngine } from '../cloud/cloudStore.ts';
import type { CommunityRemote } from './types.ts';
import { MemoryCommunityRemote } from './MemoryCommunityRemote.ts';
import { SupabaseCommunityRemote } from './SupabaseCommunityRemote.ts';
import { UnconfiguredCommunityRemote } from './UnconfiguredCommunityRemote.ts';

let remote: CommunityRemote | null = null;
let forceMemory = false;

/**
 * Active community remote.
 * - Supabase configured → SupabaseCommunityRemote (never seeds fake pubs).
 * - Supabase missing → UnconfiguredCommunityRemote (explicit unavailable).
 * - Tests / explicit demos only → MemoryCommunityRemote.
 */
export function getCommunityRemote(): CommunityRemote {
  if (remote) return remote;
  if (forceMemory) {
    remote = new MemoryCommunityRemote();
    return remote;
  }
  if (!isSupabaseConfigured()) {
    remote = new UnconfiguredCommunityRemote();
    return remote;
  }
  remote = new SupabaseCommunityRemote({
    token: () => getActiveCloudEngine().getAccessToken(),
    ownerId: () => getActiveCloudEngine().getState().user?.id ?? null,
    refreshSession: () => getActiveCloudEngine().refreshAccessToken(),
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
  return useMemoryCommunityRemoteForDemo();
}
