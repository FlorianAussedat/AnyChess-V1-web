-- AnyChess 0.1.0 — Lot 05C — Retour arrière de anychess_sync_v1.sql.
-- FICHIER LOCAL NON APPLIQUÉ.
-- Refuse de supprimer des données synchronisées. Exporter d'abord les espaces
-- puis les vider explicitement si une suppression définitive est voulue.

begin;

do $$
begin
  if exists (select 1 from anychess_sync.entities) then
    raise exception 'anychess_sync_rollback_refused: entities present';
  end if;
end $$;

drop function public.anychess_sync_v1_open(jsonb);
drop function public.anychess_sync_v1_push(jsonb);
drop function public.anychess_sync_v1_lookup(jsonb);
drop function public.anychess_sync_v1_pull(jsonb);
drop function public.anychess_sync_v1_snapshot(jsonb);
drop function public.anychess_sync_v1_complete_reconcile(jsonb);
drop schema anychess_sync cascade;
drop role anychess_sync_writer;

commit;
