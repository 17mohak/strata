-- Runs supabase.sql on a plain Postgres and checks its rules. Everything of Supabase that it needs is imitated here.
-- In an empty database of a throw-away server:  psql -v ON_ERROR_STOP=1 -f frontend/lib/sync/test/supabase.check.sql

\set QUIET on
set client_min_messages = warning;
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated;
-- The worst case that Supabase documents: new tables start with every privilege granted to everyone.
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;

\ir ../supabase.sql

\set ada '00000000-0000-0000-0000-00000000000a'
\set bob '00000000-0000-0000-0000-00000000000b'
insert into auth.users values (:'ada'), (:'bob');

create function pg_temp.expect(what text, ok boolean) returns void language plpgsql
  as $$ begin if ok is not true then raise exception 'FAILED: %', what; end if; raise notice 'ok  %', what; end $$;
create function pg_temp.fails(what text, state text, command text) returns void language plpgsql as $$
begin
  begin execute command;
  exception when others then
    perform pg_temp.expect(what || ' (' || sqlstate || ')', sqlstate = state); return;
  end;
  raise exception 'FAILED: % went through', what;
end $$;
create function pg_temp.push(c text, i text, b text, base bigint) returns bigint language sql
  as $$ select seq from public.strata_push(jsonb_build_array(jsonb_build_object('collection', c, 'id', i, 'body', b, 'base', base))) $$;
set client_min_messages = notice;

set role authenticated;
set request.jwt.claim.sub = :'ada';
select pg_temp.expect('a push numbers its changes in order',
  (select array_agg(seq) from public.strata_push('[{"collection":"cues","id":"1","body":"a","base":0},{"collection":"crate","id":"1","body":"b","base":0}]')) = array[1, 2]::bigint[]);
select pg_temp.expect('a change on the current version goes through', pg_temp.push('cues', '1', 'a2', 1) = 3);
select pg_temp.expect('a change on an old version does not', pg_temp.push('cues', '1', 'lost', 1) is null);
select pg_temp.expect('nor does a second creation', pg_temp.push('cues', '1', 'lost', 0) is null);
select pg_temp.expect('a refusal uses up no number', pg_temp.push('cues', '2', 'c', 0) = 4);
select pg_temp.expect('the rows are what was accepted',
  (select array_agg(body order by seq) from public.strata_records) = array['b', 'a2', 'c']);
select pg_temp.fails('a record of audio size', '23514', $$select pg_temp.push('cues', 'big', repeat('x', 540001), 0)$$);
select pg_temp.fails('an odd collection name', '23514', $$select pg_temp.push('Cues!', 'x', 'x', 0)$$);

set request.jwt.claim.sub = :'bob';
select pg_temp.expect('another user sees nothing', (select count(*) from public.strata_records) = 0 and (select count(*) from public.strata_heads) = 0);
select pg_temp.expect('another user has numbers of their own', pg_temp.push('cues', '1', 'bob', 0) = 1);
select pg_temp.fails('writing a row for someone else', '42501',
  $$insert into public.strata_records values ('00000000-0000-0000-0000-00000000000a', 'cues', 'x', 'x', 99)$$);
select pg_temp.fails('giving a row to someone else', '42501',
  $$update public.strata_records set user_id = '00000000-0000-0000-0000-00000000000a'$$);
update public.strata_records set body = 'bob was here';
select pg_temp.fails('deleting rows directly', '42501', 'delete from public.strata_records');
select pg_temp.fails('reading the accounts', '42501', 'select * from auth.users');

set role anon;
select pg_temp.fails('reading while signed out', '42501', 'select * from public.strata_records');
select pg_temp.fails('pushing while signed out', '42501', $$select * from public.strata_push('[]')$$);
select pg_temp.fails('deleting an account while signed out', '42501', 'select public.strata_delete_account()');
set role authenticated;
set request.jwt.claim.sub = '';
select pg_temp.fails('pushing without a user', '28000', $$select * from public.strata_push('[]')$$);
select pg_temp.fails('deleting without a user', '28000', 'select public.strata_delete_account()');

set request.jwt.claim.sub = :'bob';
select public.strata_delete_account();
select pg_temp.fails('a token that outlives its account', '23503', $$select pg_temp.push('cues', '1', 'ghost', 0)$$);
reset role;
select pg_temp.expect('deleting an account removes its rows and nobody else''s',
  (select array_agg(distinct user_id) from public.strata_records) = array[:'ada']::uuid[]
  and (select array_agg(user_id) from public.strata_heads) = array[:'ada']::uuid[]
  and (select array_agg(id) from auth.users) = array[:'ada']::uuid[]);
select pg_temp.expect('one user could not touch another''s rows', not exists (select from public.strata_records where body like 'bob%'));
