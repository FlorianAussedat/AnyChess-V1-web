-- Lot 05D.2B — contrôle du contrat installé. Lecture seule.

select n.nspname, c.relname, c.relrowsecurity as rls
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'anychess_sync'
order by 2;

select p.proname, pg_get_function_identity_arguments(p.oid) as args
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname like 'anychess_sync_v1_%'
order by 1;

select entity_kind, min_payload, max_payload
from anychess_sync.entity_kinds
order by rank;

select suspended from anychess_sync.service;

select grantee, privilege_type, routine_name
from information_schema.routine_privileges
where routine_schema = 'public' and routine_name like 'anychess_sync_v1_%'
order by routine_name, grantee;

select id, public, file_size_limit, allowed_mime_types
from storage.buckets
where id = 'sqlite-cloud-backups';
