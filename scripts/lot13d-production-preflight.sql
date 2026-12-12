-- Read-only, no user identifiers or document content in the result.
begin read only;
set local statement_timeout = '10s';
select current_setting('server_version') as server_version;
select count(*) as documents, count(distinct user_id) as owners,
  count(*) filter (where revision is null or revision < 1) as invalid_revisions
from public.user_documents;
select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns where table_schema = 'public'
order by table_name, ordinal_position;
select c.relname, c.relkind, pg_get_userbyid(c.relowner) as owner,
  c.relrowsecurity, c.relforcerowsecurity, c.relacl
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r','p','v','m','S','f')
order by c.relname;
select conrelid::regclass as relation, conname, pg_get_constraintdef(c.oid)
from pg_constraint c join pg_namespace n on n.oid = c.connamespace
where n.nspname = 'public' order by conrelid::regclass::text, conname;
select tablename, indexname, indexdef from pg_indexes where schemaname = 'public';
select tablename, policyname, roles, cmd, qual, with_check from pg_policies where schemaname = 'public';
select p.oid::regprocedure as signature, p.prosecdef, p.proconfig, p.proacl
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' order by p.oid::regprocedure::text;
select c.relname, t.tgname, t.tgisinternal, pg_get_triggerdef(t.oid)
from pg_trigger t join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public';
select pg_get_userbyid(a.defaclrole) as creator, a.defaclobjtype, a.defaclacl
from pg_default_acl a join pg_namespace n on n.oid = a.defaclnamespace where n.nspname = 'public';
select has_table_privilege('anon','public.user_documents','SELECT') as anonymous_document_read,
  has_table_privilege('authenticated','public.user_documents','TRUNCATE') as excess_document_privilege,
  to_regprocedure('auth.uid()') is not null as auth_uid_present,
  to_regprocedure('pg_catalog.sha256(bytea)') is not null as score_hash_present;
rollback;
