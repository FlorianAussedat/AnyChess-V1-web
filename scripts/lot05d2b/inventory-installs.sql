-- Lecture seule. Inventaire du staging ovpjzkkqoecqrrvxpygf uniquement.
-- Ne rien supprimer. Ne pas exécuter sur le projet principal ni sur le projet en pause.

select user_id, app_id, count(*) as installations,
  count(*) filter (where last_seen_at >= now() - interval '180 days') as recent,
  max(last_seen_at) as last_seen
from anychess_sync.installations
group by user_id, app_id
order by user_id, app_id;

select user_id, app_id, count(*) as entities, coalesce(sum(octet_length(payload)), 0) as payload_bytes
from anychess_sync.entities
where deleted = false
group by user_id, app_id
order by user_id, app_id;

select user_id, app_id, count(*) as receipts
from anychess_sync.receipts
group by user_id, app_id
order by user_id, app_id;

select user_id, app_id, count(*) as backups, coalesce(sum(byte_size), 0) as backup_bytes
from public.sqlite_cloud_backups
group by user_id, app_id
order by user_id, app_id;

select bucket_id, name, owner
from storage.objects
where bucket_id = 'sqlite-cloud-backups'
order by name;
