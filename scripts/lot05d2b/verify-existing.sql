-- Lot 05D.2B — vérification d'un staging déjà installé.
-- Lecture seule. Ne rejoue aucune migration.
-- À exécuter uniquement sur ovpjzkkqoecqrrvxpygf, après contrôle d'identité.

select current_database() as database, version() as postgres;

select count(*) as sync_tables
from information_schema.tables
where table_schema = 'anychess_sync';

select p.proname
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname like 'anychess_sync_v1_%'
order by 1;

select entity_kind, min_payload, max_payload
from anychess_sync.entity_kinds
order by rank;

select suspended from anychess_sync.service;

select c.relname, c.relrowsecurity as rls
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('anychess_sync', 'public')
  and c.relkind = 'r'
  and (n.nspname = 'anychess_sync' or c.relname = 'sqlite_cloud_backups')
order by 1;

select grantee, privilege_type, routine_name
from information_schema.routine_privileges
where routine_schema = 'public' and routine_name like 'anychess_sync_v1_%'
order by routine_name, grantee;

select id, public, file_size_limit, allowed_mime_types
from storage.buckets
where id = 'sqlite-cloud-backups';

select count(*) as auth_users from auth.users;
select count(*) as backups from public.sqlite_cloud_backups;
