-- Tables, access rules and functions for sync. Paste into the SQL editor of a new Supabase project and run it once.
-- NEVER RUN ON SUPABASE. Checked on a plain Postgres 16 with test/supabase.check.sql.
-- Based on https://supabase.com/docs/guides/database/postgres/row-level-security, read on 27 December 2026.

begin;

create table public.strata_heads (
  user_id uuid primary key references auth.users (id) on delete cascade,
  seq bigint not null default 0
);

create table public.strata_records (
  user_id uuid not null references auth.users (id) on delete cascade,
  collection text not null check (collection ~ '^[a-z]{1,32}$'),
  id text not null check (char_length(id) between 1 and 512),
  -- The record as JSON text: the 512 KB of fields that guard.ts allows, and a little for the name and the stamps.
  body text not null check (octet_length(body) <= 540000),
  seq bigint not null,
  primary key (user_id, collection, id),
  unique (user_id, seq)
);

-- Row-level security decides which rows, grants decide which actions. Both are needed: a project may hand every
-- privilege on new tables to anyone by default.
alter table public.strata_heads enable row level security;
alter table public.strata_records enable row level security;
revoke all on public.strata_heads, public.strata_records from public, anon, authenticated;
grant select, insert, update on public.strata_heads, public.strata_records to authenticated;

create policy "own head" on public.strata_heads for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own records" on public.strata_records for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Stores each change if the row still has the version the device last saw. Returns one row per change in the same order,
-- seq null where another device was faster. Runs with the caller's rights, so the policies above apply.
create function public.strata_push(changes jsonb) returns table (seq bigint)
language plpgsql security invoker set search_path = ''
as $$
#variable_conflict use_column
declare
  me constant uuid := auth.uid();
  head bigint;
  change jsonb;
begin
  if me is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  insert into public.strata_heads (user_id) values (me) on conflict do nothing;
  -- This lock lasts until the end of the transaction, so the pushes of one user take turns and their numbers become
  -- visible in order. Without it a device could read number 6, move its cursor past 5 and never see 5.
  select h.seq into head from public.strata_heads h where h.user_id = me for update;
  for change in select c.value from jsonb_array_elements(changes) with ordinality c order by c.ordinality loop
    insert into public.strata_records as r (user_id, collection, id, body, seq)
    values (me, change ->> 'collection', change ->> 'id', change ->> 'body', head + 1)
    on conflict (user_id, collection, id) do update set body = excluded.body, seq = excluded.seq
      where r.seq = (change ->> 'base')::bigint;
    if found then
      head := head + 1;
      return query select head;
    else
      return query select null::bigint;
    end if;
  end loop;
  update public.strata_heads h set seq = head where h.user_id = me;
end;
$$;

-- Deletes the caller's account. The rows above go with it, because they refer to it with "on delete cascade".
-- UNVERIFIED on Supabase: that the owner of this function may delete from auth.users.
create function public.strata_delete_account() returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;

-- Postgres lets everyone run a new function until told otherwise.
revoke execute on function public.strata_push(jsonb), public.strata_delete_account() from public, anon;
grant execute on function public.strata_push(jsonb), public.strata_delete_account() to authenticated;

commit;
