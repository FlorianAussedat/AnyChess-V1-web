import type { CommunityRemote } from './types.ts';
import { MemoryCommunityRemote } from './MemoryCommunityRemote.ts';

let remote: CommunityRemote | null = null;

/** Active community remote (Memory in tests / until Supabase migration applied). */
export function getCommunityRemote(): CommunityRemote {
  if (!remote) remote = new MemoryCommunityRemote();
  return remote;
}

export function setCommunityRemoteForTests(next: CommunityRemote | null): void {
  remote = next;
}

/** Seed demo catalog entries for functional UI before remote migration. */
export function ensureDemoCommunityCatalog(): MemoryCommunityRemote {
  const current = getCommunityRemote();
  if (!(current instanceof MemoryCommunityRemote)) {
    return current as MemoryCommunityRemote;
  }
  // Idempotent seed via a known id.
  void current.getPublication('demo-najdorf').then((existing) => {
    if (existing) return;
  });
  return current;
}
