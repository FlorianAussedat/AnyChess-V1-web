-- AnyChess 0.1.0 — Lot 05D.2A — Durcissement du contrat distant.
-- FICHIER LOCAL NON APPLIQUÉ. Complète anychess_sync_v1.sql et anychess_sync_payload_v2.sql.
-- Aucune migration distante. À exécuter seulement dans un environnement isolé autorisé.

begin;

-- Les privilèges par défaut de Supabase accordent EXECUTE à service_role sur les
-- nouvelles fonctions de public. Seul authenticated doit appeler ces façades.
revoke all on function public.anychess_sync_v1_open(jsonb), public.anychess_sync_v1_push(jsonb),
  public.anychess_sync_v1_lookup(jsonb), public.anychess_sync_v1_pull(jsonb), public.anychess_sync_v1_snapshot(jsonb),
  public.anychess_sync_v1_complete_reconcile(jsonb) from service_role;

-- La version 1 opaque n'est plus admise : une entité v1 stockée bloquerait
-- toutes les installations v2 de l'espace.
update anychess_sync.entity_kinds set min_payload = 2 where entity_kind in ('folder', 'game', 'annotation');

commit;
