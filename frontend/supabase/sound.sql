-- Sound in the account: a private bucket with one file per song, at <user id>/<song id>.
-- Run once, after lib/sync/supabase.sql. An account without a row in strata_sound can store no sound, so giving someone
-- room is a decision made here, by hand:  insert into public.strata_sound values ('<user id>', 900000000);
begin;

create table public.strata_sound (
  user_id uuid primary key references auth.users (id) on delete cascade,
  bytes bigint not null check (bytes >= 0)
);
alter table public.strata_sound enable row level security;
revoke all on public.strata_sound from public, anon, authenticated;
grant select on public.strata_sound to authenticated;
create policy "own allowance" on public.strata_sound for select to authenticated using (user_id = (select auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('strata-sound', 'strata-sound', false, 45000000, array['application/octet-stream']);

-- True while the caller has room left. The size of the file on its way is not known here, so the last one may go over.
create function public.strata_sound_room() returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select a.bytes from public.strata_sound a where a.user_id = auth.uid()), 0)
    > coalesce((select sum((o.metadata ->> 'size')::bigint) from storage.objects o
                where o.bucket_id = 'strata-sound' and o.name like auth.uid()::text || '/%'), 0);
$$;
revoke execute on function public.strata_sound_room() from public, anon;
grant execute on function public.strata_sound_room() to authenticated;

create policy "strata sound: read own" on storage.objects for select to authenticated
  using (bucket_id = 'strata-sound' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "strata sound: remove own" on storage.objects for delete to authenticated
  using (bucket_id = 'strata-sound' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "strata sound: add own" on storage.objects for insert to authenticated
  with check (bucket_id = 'strata-sound' and name ~ ('^' || (select auth.uid())::text || '/[0-9a-f]{32}$') and (select public.strata_sound_room()));

commit;
