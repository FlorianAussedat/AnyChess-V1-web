-- Lot 05D.2B — inventaire en lecture seule du staging isolé.
-- N'écrit rien. À exécuter uniquement sur ovpjzkkqoecqrrvxpygf.

select current_database() as database, current_user as role, version() as postgres;

select nspname as schema
from pg_namespace
where nspname not like 'pg_%' and nspname <> 'information_schema'
order by 1;

select table_schema, table_name
from information_schema.tables
where table_schema not in ('pg_catalog', 'information_schema')
order by 1, 2;

select id, name, public, file_size_limit
from storage.buckets
order by 1;

select count(*) as auth_users from auth.users;

select proname
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and proname like 'anychess_sync%'
order by 1;
