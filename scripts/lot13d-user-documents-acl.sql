-- Prepared only. Run after separate deployment authorization.
-- RLS cannot protect privileges such as TRUNCATE.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
revoke all on public.user_documents from public, anon, authenticated;
grant select, insert, update, delete on public.user_documents to authenticated;
commit;
