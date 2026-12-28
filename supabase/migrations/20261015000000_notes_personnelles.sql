-- Notes personnelles sur les lignes du registre d'information
--
-- Chaque compte peut noter un texte libre sur une ligne d'un tableau du registre (un contrat, un
-- service, un prestataire…). Une note n'est visible et modifiable que par son auteur : la base ne
-- renvoie à chacun que ses propres notes. Les notes ne font pas partie du registre : elles ne sont
-- ni exportées vers l'ACPR, ni contrôlées par le rapport d'anomalies, ni recopiées lors de la
-- création d'une nouvelle année, et une année clôturée reste annotable. Elles ne sont pas inscrites
-- au journal d'activité (contenu personnel).
-- Une ligne est désignée par son tableau (section de l'application) et sa clé (valeurs de la clé
-- primaire, séparées par « | »).
-- Migration idempotente : elle peut être rejouée sans erreur.
-- Retour arrière : supabase/rollback/20261015000000_notes_personnelles_rollback.sql

begin;

set local client_min_messages = warning;

create table if not exists public.registre_notes (
  id          uuid primary key default gen_random_uuid(),
  utilisateur uuid not null default auth.uid(),
  annee       smallint not null references public.registre_annees (annee) on delete cascade,
  section     text not null,
  ligne       text not null,
  texte       text not null check (btrim(texte) <> '' and length(texte) <= 4000),
  cree_le     timestamptz not null default now(),
  modifie_le  timestamptz not null default now(),
  constraint registre_notes_unique unique (utilisateur, annee, section, ligne)
);

comment on table public.registre_notes is
  'Notes personnelles sur les lignes du registre : visibles par leur seul auteur, hors registre';

create or replace function public.registre_notes_horodatage()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.utilisateur := coalesce(old.utilisateur, new.utilisateur);
  new.cree_le := coalesce(old.cree_le, now());
  new.modifie_le := now();
  return new;
end;
$$;

drop trigger if exists horodatage on public.registre_notes;
create trigger horodatage before insert or update on public.registre_notes
  for each row execute function public.registre_notes_horodatage();

-- Chacun ne voit, ne crée, ne modifie et ne supprime que ses propres notes
alter table public.registre_notes enable row level security;
revoke all on public.registre_notes from public, anon, authenticated;
grant select, insert, update, delete on public.registre_notes to authenticated;

drop policy if exists notes_de_leur_auteur on public.registre_notes;
create policy notes_de_leur_auteur on public.registre_notes for all to authenticated
  using (utilisateur = auth.uid() and public.current_registre_role() is not null)
  with check (utilisateur = auth.uid() and public.current_registre_role() is not null);

revoke all on function public.registre_notes_horodatage() from public, anon, authenticated;

commit;
