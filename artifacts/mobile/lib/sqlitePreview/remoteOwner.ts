/**
 * Stable local owner for a Supabase Auth user.
 * The same account id is used by AnyChess Preview and AnyChess Dev.
 * Business files stay separate per Android package.
 */
const SUPABASE_USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function ownerIdFromSupabaseUser(userId: string): string {
  const normalized = userId.trim().toLowerCase();
  if (!SUPABASE_USER_ID.test(normalized)) throw new Error('sqlitepreview_owner_invalid');
  return `acct-${normalized.replace(/-/g, '')}`;
}

export function supabaseUserIdFromOwner(owner: string): string | null {
  const match = /^acct-([0-9a-f]{32})$/.exec(owner);
  if (!match) return null;
  const hex = match[1];
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
