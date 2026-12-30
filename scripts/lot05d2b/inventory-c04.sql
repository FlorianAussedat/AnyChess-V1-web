-- Staging ovpjzkkqoecqrrvxpygf only. Read before and after each campaign.
-- Replace c04c-all with the exact campaign ID. The C03 prefix is the marker
-- format used by registry.ts. A marker is evidence, never permission to delete.
with parameters as (
  select 'C03-c04c-all-'::text as marker
), fixtures as (
  select id, upper(substring(email from '-([cd])@')) as label
  from auth.users
  where email ~ '^lot05d2b-[0-9a-f]{14}-[cd]@example[.]test$'
), scopes as (
  select f.*, v.app_id from fixtures f cross join (values ('preview'), ('dev')) v(app_id)
)
select s.label, s.app_id,
  (select count(*) from anychess_sync.installations i
    where i.user_id = s.id and i.app_id = s.app_id) as installations,
  (select count(*) from anychess_sync.receipts r
    where r.user_id = s.id and r.app_id = s.app_id) as receipts,
  (select count(*) from anychess_sync.receipts r
    where r.user_id = s.id and r.app_id = s.app_id and r.outcome = 'conflict') as conflict_receipts,
  (select count(*) from public.sqlite_cloud_backups b
    where b.user_id = s.id and b.app_id = s.app_id) as backups,
  count(e.entity_id) filter (where e.deleted) as tombstones,
  count(e.entity_id) filter (where not e.deleted) as live,
  count(e.entity_id) filter (where not e.deleted and strpos(e.payload, parameters.marker) > 0) as marked_live,
  count(e.entity_id) filter (where not e.deleted and e.entity_kind = 'folder' and strpos(e.payload, parameters.marker) > 0) as marked_folders,
  count(e.entity_id) filter (where not e.deleted and e.entity_kind = 'game' and strpos(e.payload, parameters.marker) > 0) as marked_games
from scopes s cross join parameters
left join anychess_sync.entities e on e.user_id = s.id and e.app_id = s.app_id
group by s.label, s.id, s.app_id
order by s.label, s.app_id;

-- Physical presence, owner and size for ordinary single-object backups.
-- Segment objects need a manifest audit and must not be inferred to be orphans.
with objects as (
  select name, owner_id, (metadata->>'size')::bigint as bytes
  from storage.objects where bucket_id = 'sqlite-cloud-backups'
)
select count(*) filter (where b.id is not null and o.name is null) as missing,
  count(*) filter (where b.id is null) as unreferenced_or_segment,
  count(*) filter (where b.id is not null and o.name is not null and
    (b.byte_size is distinct from o.bytes or b.user_id::text is distinct from o.owner_id)) as mismatched,
  count(*) filter (where b.id is not null and o.name is not null) as linked
from public.sqlite_cloud_backups b full join objects o on o.name = b.storage_path;
