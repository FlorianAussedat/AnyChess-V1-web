-- AnyChess 0.1.0 — Lot 05C — Coupure d'urgence sans perte de données.
-- FICHIER LOCAL NON APPLIQUÉ.
-- Retire l'accès aux RPC. Les données distantes et les outbox locales restent.
-- Réouverture : rejouer les GRANT EXECUTE de la fin de anychess_sync_v1.sql.

begin;
revoke execute on function public.anychess_sync_v1_open(jsonb), public.anychess_sync_v1_push(jsonb),
  public.anychess_sync_v1_lookup(jsonb), public.anychess_sync_v1_pull(jsonb), public.anychess_sync_v1_snapshot(jsonb),
  public.anychess_sync_v1_complete_reconcile(jsonb) from authenticated;
revoke execute on function anychess_sync.open(jsonb), anychess_sync.push(jsonb), anychess_sync.lookup(jsonb),
  anychess_sync.pull(jsonb), anychess_sync.snapshot(jsonb), anychess_sync.complete_reconcile(jsonb) from authenticated;
commit;
