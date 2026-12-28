-- AnyChess 0.1.0 — Lot 05D.2A bis — Retour arrière du protocole 2.
-- FICHIER LOCAL NON APPLIQUÉ. Retire la façade ajoutée avant anychess_sync_v1_rollback.sql.
begin;
do $$
begin
  if exists (select 1 from anychess_sync.entities) or exists (select 1 from anychess_sync.versions) then
    raise exception 'anychess_sync_rollback_refused: entities present';
  end if;
end $$;
drop function public.anychess_sync_v1_content(jsonb);
commit;
