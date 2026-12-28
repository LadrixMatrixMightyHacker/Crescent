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

-- Fichiers d'un livrable : ils arrivent un par un, puis partent avec lui.
-- complet : faux tant que tous les fichiers annoncés ne sont pas là. ticket : le droit de les envoyer.
alter table public.livrables add column if not exists complet boolean not null default true;
alter table public.livrables add column if not exists ticket uuid;
alter table public.livrables add column if not exists ticket_fin timestamptz;
create table if not exists public.livrables_fichiers (
  livrable_id uuid    not null references public.livrables (id) on delete cascade,
  numero      integer not null,
  contenu     bytea   not null,
  primary key (livrable_id, numero)
);
alter table public.livrables_fichiers enable row level security;
revoke all on public.livrables_fichiers from anon, authenticated;
grant select on public.livrables_fichiers to authenticated;
drop policy if exists "livrables_fichiers_select_own" on public.livrables_fichiers;
create policy "livrables_fichiers_select_own" on public.livrables_fichiers for select to authenticated
  using (exists (select 1 from public.livrables l where l.id = livrable_id and l.user_id = (select auth.uid())));

-- Un seul appareil prend chaque livrable. S'il s'arrête en route, un autre le reprend après 10 minutes.
-- Un livrable à qui il manque des fichiers part sans eux après une heure ; « recus » dit lesquels sont là.
create or replace function public.prendre_livrables() returns table (id uuid, livrable jsonb, depose_le timestamptz)
language sql security invoker set search_path = '' as $$
  update public.livrables l set pris_le = now()
  where l.id in (
    select x.id from public.livrables x
    where (x.pris_le is null or x.pris_le < now() - interval '10 minutes')
      and (x.complet or x.ticket_fin < now())
    order by x.created_at limit 50 for update skip locked)
  returning l.id, l.livrable || jsonb_build_object('recus', coalesce(
    (select jsonb_agg(f.numero order by f.numero) from public.livrables_fichiers f where f.livrable_id = l.id), '[]'::jsonb)), l.created_at
$$;
revoke all on function public.prendre_livrables() from public, anon;
grant execute on function public.prendre_livrables() to authenticated;

-- En base64 : l'API de Supabase ne renvoie pas un fichier brut.
create or replace function public.lire_fichier(livrable uuid, numero integer) returns text
language sql stable security invoker set search_path = '' as $$
  select translate(encode(f.contenu, 'base64'), E'\n', '') from public.livrables_fichiers f where f.livrable_id = lire_fichier.livrable and f.numero = lire_fichier.numero
$$;
revoke all on function public.lire_fichier(uuid, integer) from public, anon;
grant execute on function public.lire_fichier(uuid, integer) to authenticated;

-- Les fonctions suivantes sont appelées par Claude, avec ton connecteur Supabase ; l'application n'y a pas accès.
create or replace function public.ajouter_livrable(type text, texte text, projet text, annexe text, sujet text, fichiers text[], out livrable_id uuid, out nouveau boolean)
language plpgsql security invoker set search_path = '' as $$
declare
  proprietaire uuid;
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
  contenu := jsonb_build_object('app', 'Crescent', 'type', type, 'projet', projet, 'annexe', annexe, 'sujet', sujet, 'texte', texte, 'fichiers', to_jsonb(fichiers));
  select l.id into livrable_id from public.livrables l where l.livrable = contenu limit 1;
  nouveau := livrable_id is null;
  if nouveau then
    insert into public.livrables as l (user_id, livrable) values (proprietaire, contenu) returning l.id into livrable_id;
  end if;
end;
$$;

-- select public.deposer_livrable(type => 'Prompt', projet => 'Mist', texte => $livrable$…$livrable$);
create or replace function public.deposer_livrable(type text, texte text, projet text default null, annexe text default null, sujet text default null)
returns text language plpgsql security invoker set search_path = '' as $$
begin
  if not (public.ajouter_livrable(type, texte, projet, annexe, sujet, '{}')).nouveau then return 'Déjà dans la boîte, rien ajouté.'; end if;
  return 'Déposé : ' || type || ', ' || coalesce(nullif(btrim(projet), ''), 'onglet Notes (' || btrim(sujet) || ')');
end;
$$;

-- select public.deposer_avec_fichiers(type => 'Identité graphique', projet => 'Mist', texte => $livrable$…$livrable$, fichiers => array['planche.png', 'logo.svg']);
-- La réponse donne la commande d'envoi de chaque fichier. Sa clé est la clé publique de l'application, celle de js/config.js.
create or replace function public.deposer_avec_fichiers(type text, texte text, fichiers text[], projet text default null, annexe text default null, sujet text default null)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  r record;
  l public.livrables;
  n integer := coalesce(cardinality(fichiers), 0);
begin
  if type = 'Note principale' then raise exception 'Une note principale n''a pas de fichier : utilise deposer_livrable.'; end if;
  if n = 0 then raise exception 'Aucun fichier annoncé : utilise deposer_livrable.'; end if;
  if n > 30 then raise exception '30 fichiers au maximum : regroupe-les dans un zip.'; end if;
  if exists (select 1 from unnest(fichiers) f where f is null or f ~ '[\\:*?"<>|[:cntrl:]]' or f ~ '(^|/)[. ]*(/|$)' or f ~ '[. ](/|$)') then
    raise exception 'Nom de fichier refusé. Donne des noms simples, comme planche.png ou web/index.html.';
  end if;
  if (select count(distinct lower(f)) from unnest(fichiers) f) < n then raise exception 'Deux fichiers ont le même nom.'; end if;
  r := public.ajouter_livrable(type, texte, projet, annexe, sujet, fichiers);
  select * into l from public.livrables x where x.id = r.livrable_id for update;
  if not r.nouveau and (l.complet or l.pris_le is not null) then return 'Déjà dans la boîte, rien ajouté.'; end if;
  update public.livrables x set complet = false, ticket = coalesce(l.ticket, gen_random_uuid()), ticket_fin = now() + interval '1 hour'
    where x.id = l.id returning * into l;
  return 'En attente de ses fichiers, à envoyer dans l''heure. Ticket : ' || l.ticket || (
    select string_agg(format($c$

%s. %s
curl -sS -X POST 'https://exnvjdsrkzjxhwjkjopp.supabase.co/rest/v1/rpc/recevoir_fichier' -H 'apikey: sb_publishable_p1TOP0VSFELz79BO0_cyXQ_Xm1NkigW' -H 'Content-Type: application/octet-stream' -H 'x-ticket: %s' -H 'x-numero: %s' --data-binary @"$DOSSIER/%s"$c$, f.i, f.nom, l.ticket, f.i, regexp_replace(f.nom, '([$`])', '\\\1', 'g')), '' order by f.i)
    from unnest(fichiers) with ordinality f(nom, i)
    where not exists (select 1 from public.livrables_fichiers x where x.livrable_id = l.id and x.numero = f.i));
end;
$$;

create or replace function public.ranger_fichier(ticket uuid, numero integer, contenu bytea) returns text
language plpgsql security invoker set search_path = '' as $$
declare
  l public.livrables;
  n integer;
  recus integer;
begin
  select * into l from public.livrables x where x.ticket = ranger_fichier.ticket and x.ticket_fin > now() and not x.complet for update;
  if l.id is null then raise exception 'Ticket inconnu, terminé ou expiré.'; end if;
  n := jsonb_array_length(l.livrable -> 'fichiers');
  if numero is null or numero < 1 or numero > n then raise exception 'Numéro de fichier inconnu.'; end if;
  if coalesce(octet_length(contenu), 0) = 0 then raise exception 'Fichier vide.'; end if;
  if octet_length(contenu) > 20 * 1024 * 1024 then raise exception 'Fichier de plus de 20 Mo.'; end if;
  insert into public.livrables_fichiers values (l.id, numero, contenu)
    on conflict on constraint livrables_fichiers_pkey do update set contenu = excluded.contenu;
  select count(*) into recus from public.livrables_fichiers f where f.livrable_id = l.id;
  if recus = n then update public.livrables x set complet = true where x.id = l.id; end if;
  return 'Reçu ' || recus || ' sur ' || n || ' : ' || (l.livrable -> 'fichiers' ->> (numero - 1)) || ', ' || octet_length(contenu) || ' octets'
    || case when recus = n then '. Livrable déposé.' else '' end;
end;
$$;

-- Un fichier texte (svg, html, css, json, md, ps1…), quand la commande curl est bloquée.
create or replace function public.joindre_texte(ticket uuid, numero integer, texte text) returns text
language sql security invoker set search_path = '' as $$ select public.ranger_fichier(ticket, numero, convert_to(texte, 'UTF8')) $$;

-- Dépose le livrable sans les fichiers qui n'ont pas pu passer. Crescent écrit leur nom dans la note.
create or replace function public.terminer_livrable(ticket uuid) returns text
language plpgsql security invoker set search_path = '' as $$
declare
  l public.livrables;
begin
  update public.livrables x set complet = true where x.ticket = terminer_livrable.ticket and not x.complet returning * into l;
  if l.id is null then return 'Rien à terminer : ce livrable est déjà déposé.'; end if;
  return 'Déposé sans : ' || (select string_agg(f.nom, ', ' order by f.i) from jsonb_array_elements_text(l.livrable -> 'fichiers') with ordinality f(nom, i)
    where not exists (select 1 from public.livrables_fichiers x where x.livrable_id = l.id and x.numero = f.i));
end;
$$;

-- La seule porte ouverte sans compte : elle n'accepte qu'un fichier annoncé, avec son ticket, pendant une heure.
create or replace function public.recevoir_fichier(bytea) returns text
language plpgsql security definer set search_path = '' as $$
declare
  h json := current_setting('request.headers', true)::json;
begin
  return public.ranger_fichier((h ->> 'x-ticket')::uuid, (h ->> 'x-numero')::integer, $1);
end;
$$;

revoke all on function public.ajouter_livrable(text, text, text, text, text, text[]) from public, anon, authenticated;
revoke all on function public.deposer_livrable(text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.deposer_avec_fichiers(text, text, text[], text, text, text) from public, anon, authenticated;
revoke all on function public.ranger_fichier(uuid, integer, bytea) from public, anon, authenticated;
revoke all on function public.joindre_texte(uuid, integer, text) from public, anon, authenticated;
revoke all on function public.terminer_livrable(uuid) from public, anon, authenticated;
revoke all on function public.recevoir_fichier(bytea) from public, authenticated;
grant execute on function public.recevoir_fichier(bytea) to anon;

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
