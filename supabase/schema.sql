-- Crescent : base de synchronisation chiffrée.
-- Le serveur ne reçoit que des blocs chiffrés sur tes appareils : il ne peut pas les lire.
-- À coller une seule fois dans Supabase > SQL Editor, puis « Run ».

create sequence if not exists public.items_seq;

create table if not exists public.items (
  user_id    uuid    not null default auth.uid() references auth.users (id) on delete cascade,
  id         text    not null,
  kind       text    not null,
  updated_at bigint  not null,
  deleted    boolean not null default false,
  payload    text,
  seq        bigint  not null default nextval('public.items_seq'),
  primary key (user_id, id)
);

create index if not exists items_user_seq on public.items (user_id, seq);

-- Chaque modification reçoit un nouveau numéro : les appareils récupèrent tout ce qui a changé depuis leur dernier passage.
create or replace function public.items_bump_seq() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.seq := nextval('public.items_seq');
  return new;
end;
$$;

drop trigger if exists items_bump_seq on public.items;
create trigger items_bump_seq before update on public.items
for each row execute function public.items_bump_seq();

-- Chacun ne voit que ses propres lignes.
alter table public.items enable row level security;

drop policy if exists "items_select_own" on public.items;
drop policy if exists "items_insert_own" on public.items;
drop policy if exists "items_update_own" on public.items;
drop policy if exists "items_delete_own" on public.items;
create policy "items_select_own" on public.items for select to authenticated using (user_id = (select auth.uid()));
create policy "items_insert_own" on public.items for insert to authenticated with check (user_id = (select auth.uid()));
create policy "items_update_own" on public.items for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "items_delete_own" on public.items for delete to authenticated using (user_id = (select auth.uid()));

grant select, insert, update, delete on public.items to authenticated;
grant usage on sequence public.items_seq to authenticated;
revoke all on public.items from anon;

-- Photos et fichiers joints (chiffrés eux aussi), rangés par compte.
insert into storage.buckets (id, name, public)
values ('files', 'files', false)
on conflict (id) do nothing;

drop policy if exists "files_select_own" on storage.objects;
drop policy if exists "files_insert_own" on storage.objects;
drop policy if exists "files_update_own" on storage.objects;
drop policy if exists "files_delete_own" on storage.objects;
create policy "files_select_own" on storage.objects for select to authenticated
  using (bucket_id = 'files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "files_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "files_update_own" on storage.objects for update to authenticated
  using (bucket_id = 'files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "files_delete_own" on storage.objects for delete to authenticated
  using (bucket_id = 'files' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Petite fonction appelée chaque jour par GitHub pour éviter la mise en pause du projet gratuit.
create or replace function public.keep_alive() returns text
language sql security invoker set search_path = '' as $$ select 'ok'::text $$;
grant execute on function public.keep_alive() to anon;
