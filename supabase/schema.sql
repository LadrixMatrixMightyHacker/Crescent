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

-- Boîte de réception : Claude y dépose un livrable, Crescent le prend, le chiffre et vide la boîte.
-- C'est la seule table dont le texte est lisible par le serveur, le temps que Crescent passe.
create table if not exists public.livrables (
  id         uuid        primary key default gen_random_uuid(),
  user_id    uuid        not null references auth.users (id) on delete cascade,
  livrable   jsonb       not null,
  created_at timestamptz not null default now(),
  pris_le    timestamptz
);
create index if not exists livrables_user on public.livrables (user_id, created_at);
alter table public.livrables enable row level security;
revoke all on public.livrables from anon, authenticated;
grant select, delete, update (pris_le) on public.livrables to authenticated;
drop policy if exists "livrables_select_own" on public.livrables;
drop policy if exists "livrables_update_own" on public.livrables;
drop policy if exists "livrables_delete_own" on public.livrables;
create policy "livrables_select_own" on public.livrables for select to authenticated using (user_id = (select auth.uid()));
create policy "livrables_update_own" on public.livrables for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "livrables_delete_own" on public.livrables for delete to authenticated using (user_id = (select auth.uid()));

-- Un seul appareil prend chaque livrable. S'il s'arrête en route, un autre le reprend après 10 minutes.
create or replace function public.prendre_livrables() returns table (id uuid, livrable jsonb, depose_le timestamptz)
language sql security invoker set search_path = '' as $$
  update public.livrables l set pris_le = now()
  where l.id in (
    select x.id from public.livrables x
    where x.pris_le is null or x.pris_le < now() - interval '10 minutes'
    order by x.created_at limit 50 for update skip locked)
  returning l.id, l.livrable, l.created_at
$$;
revoke all on function public.prendre_livrables() from public, anon;
grant execute on function public.prendre_livrables() to authenticated;

-- Appelée par Claude, avec ton connecteur Supabase ; l'application n'y a pas accès.
-- select public.deposer_livrable(type => 'Prompt', projet => 'Mist', texte => $livrable$…$livrable$);
create or replace function public.deposer_livrable(type text, texte text, projet text default null, annexe text default null, sujet text default null)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  proprietaire uuid;
  deja uuid;
  contenu jsonb;
begin
  if type is null or type not in ('Note principale', 'Contexte', 'Prompt', 'Identité graphique', 'Review', 'Résumé', 'Setup', 'Backup') then
    raise exception 'Type inconnu : %. Types possibles : Note principale, Contexte, Prompt, Identité graphique, Review, Résumé, Setup, Backup.', type;
  end if;
  if btrim(coalesce(texte, '')) = '' then raise exception 'Texte vide.'; end if;
  projet := nullif(btrim(projet), '');
  annexe := nullif(btrim(annexe), '');
  sujet := nullif(btrim(sujet), '');
  if projet is null and sujet is null then raise exception 'Donne un projet, ou un sujet si le livrable va dans l''onglet Notes.'; end if;
  select u.id into strict proprietaire from auth.users u order by u.created_at limit 1; -- le premier compte : le tien
  contenu := jsonb_build_object('app', 'Crescent', 'type', type, 'projet', projet, 'annexe', annexe, 'sujet', sujet, 'texte', texte, 'fichiers', '[]'::jsonb);
  select l.id into deja from public.livrables l where l.livrable = contenu limit 1;
  if deja is not null then return 'Déjà dans la boîte, rien ajouté.'; end if;
  insert into public.livrables (user_id, livrable) values (proprietaire, contenu);
  return 'Déposé : ' || type || ', ' || coalesce(projet, 'onglet Notes (' || sujet || ')');
end;
$$;
revoke all on function public.deposer_livrable(text, text, text, text, text) from public, anon, authenticated;

-- La consigne que Claude relit avant chaque dépôt, et le projet Crescent de chaque projet Claude.
create table if not exists public.consigne (
  id         boolean     primary key default true check (id),
  texte      text        not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.projets_claude (
  projet_claude text primary key,
  projet        text
);
alter table public.consigne enable row level security;
alter table public.projets_claude enable row level security;
revoke all on public.consigne, public.projets_claude from anon, authenticated;
