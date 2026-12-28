-- Annuaire des prestataires TIC
--
-- Outil de travail du gestionnaire, distinct du registre d'information : un prestataire y est saisi
-- une seule fois, pour toutes les années, avec des informations internes et un statut :
--   actif    : relation en cours, proposé quand on complète un registre ;
--   inactif  : relation terminée, conservé mais plus proposé ;
--   archive  : masqué des listes, conservé pour un usage futur, restaurable.
-- L'annuaire n'est ni exporté vers l'ACPR ni contrôlé par le rapport d'anomalies. Changer le
-- statut d'un prestataire ne modifie aucun registre.
--   - L'annuaire est prérempli avec les prestataires déjà présents dans les registres (statut actif).
--   - Un prestataire ajouté à un registre (saisie, import, copie d'année) rejoint l'annuaire s'il
--     n'y est pas encore (même code et même type de code) ; l'annuaire n'est jamais modifié ensuite
--     par le registre.
--   - ri_presence_prestataires() indique, par code, les registres où le prestataire figure.
-- Lecture : comptes ayant un rôle sur le registre ; écriture : gestionnaire du registre.
-- Migration idempotente : elle peut être rejouée sans erreur.
-- Retour arrière : supabase/rollback/20261014000000_annuaire_prestataires_rollback.sql

begin;

set local client_min_messages = warning;

create table if not exists public.prestataires_annuaire (
  id                  uuid primary key default gen_random_uuid(),
  -- Identité (mêmes règles de format que le tableau B_05.01 du registre)
  code                text not null check (btrim(code) <> ''),
  type_code           text not null check (type_code in ('LEI', 'EUID') or type_code ~ '^[A-Z]{2}_(CRN|VAT|PNR|NIN)$'),
  code_supp           text,
  type_code_supp      text check (type_code_supp in ('LEI', 'EUID', 'CRN', 'VAT', 'PNR', 'NIN')),
  raison_sociale      text not null check (btrim(raison_sociale) <> ''),
  nom_latin           text not null check (btrim(nom_latin) <> ''),
  type_personne       smallint not null check (type_personne in (1, 2)),
  pays_siege          text not null check (pays_siege ~ '^[A-Z]{2}$'),
  -- Informations internes, jamais transmises
  contact_nom         text,
  contact_email       text,
  responsable_interne text,
  commentaire         text,
  statut              text not null default 'actif' check (statut in ('actif', 'inactif', 'archive')),
  cree_le             timestamptz not null default now(),
  cree_par            uuid,
  modifie_le          timestamptz not null default now(),
  modifie_par         uuid,
  constraint prestataires_annuaire_code_unique unique (code, type_code),
  constraint prestataires_annuaire_lei check (type_code <> 'LEI' or public.ri_lei_valide(code)),
  constraint prestataires_annuaire_code_supp check ((code_supp is null) = (type_code_supp is null)),
  -- Une personne morale est identifiée par son LEI ou son EUID (même règle que B_05.01)
  constraint prestataires_annuaire_personne_morale check (type_personne <> 1 or type_code in ('LEI', 'EUID'))
);

comment on table public.prestataires_annuaire is
  'Annuaire des prestataires TIC (outil de travail, hors registre d''information) : statut actif, inactif ou archive';

drop trigger if exists ri_horodatage on public.prestataires_annuaire;
create trigger ri_horodatage before insert or update on public.prestataires_annuaire
  for each row execute function public.ri_horodatage();

-- Droits : lecture pour les comptes du registre, écriture pour le gestionnaire
alter table public.prestataires_annuaire enable row level security;
revoke all on public.prestataires_annuaire from public, anon, authenticated;
grant select, insert, update, delete on public.prestataires_annuaire to authenticated;

drop policy if exists annuaire_lecture on public.prestataires_annuaire;
create policy annuaire_lecture on public.prestataires_annuaire for select to authenticated
  using (public.current_registre_role() is not null);
drop policy if exists annuaire_creation on public.prestataires_annuaire;
create policy annuaire_creation on public.prestataires_annuaire for insert to authenticated
  with check (public.current_registre_role() = 'gestionnaire');
drop policy if exists annuaire_modification on public.prestataires_annuaire;
create policy annuaire_modification on public.prestataires_annuaire for update to authenticated
  using (public.current_registre_role() = 'gestionnaire')
  with check (public.current_registre_role() = 'gestionnaire');
drop policy if exists annuaire_suppression on public.prestataires_annuaire;
create policy annuaire_suppression on public.prestataires_annuaire for delete to authenticated
  using (public.current_registre_role() = 'gestionnaire');

-- Préremplissage avec les prestataires des registres (fiche de l'année la plus récente)
insert into public.prestataires_annuaire (code, type_code, code_supp, type_code_supp, raison_sociale, nom_latin,
                                          type_personne, pays_siege)
select distinct on (code, type_code) code, type_code, code_supp, type_code_supp, raison_sociale, nom_latin,
       type_personne, pays_siege
  from public.ri_prestataires
 order by code, type_code, annee desc
on conflict (code, type_code) do nothing;

-- Un prestataire ajouté à un registre rejoint l'annuaire s'il n'y est pas encore
create or replace function public.ri_prestataire_vers_annuaire()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.prestataires_annuaire (code, type_code, code_supp, type_code_supp, raison_sociale, nom_latin,
                                            type_personne, pays_siege)
  select distinct on (code, type_code) code, type_code, code_supp, type_code_supp, raison_sociale, nom_latin,
         type_personne, pays_siege
    from nouvelles
   order by code, type_code, annee desc
  on conflict (code, type_code) do nothing;
  return null;
end;
$$;

revoke all on function public.ri_prestataire_vers_annuaire() from public, anon, authenticated;

drop trigger if exists vers_annuaire on public.ri_prestataires;
create trigger vers_annuaire after insert on public.ri_prestataires
  referencing new table as nouvelles
  for each statement execute function public.ri_prestataire_vers_annuaire();

-- Registres où figure chaque prestataire (par code et type de code)
create or replace function public.ri_presence_prestataires()
returns table (code text, type_code text, annees smallint[])
language sql
stable
security invoker
set search_path = ''
as $$
  select p.code, p.type_code, array_agg(distinct p.annee order by p.annee)
    from public.ri_prestataires p
   group by p.code, p.type_code
$$;

revoke all on function public.ri_presence_prestataires() from public, anon;
grant execute on function public.ri_presence_prestataires() to authenticated;

-- Journal d'activité : ajouts, modifications et suppressions dans l'annuaire
create or replace function public.journaliser_annuaire()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  auteur record;
  nb integer;
  act text := case tg_op when 'INSERT' then 'ajout' when 'UPDATE' then 'modification' else 'suppression' end;
begin
  if tg_op = 'DELETE' then
    select count(*) into nb from anciennes;
  else
    select count(*) into nb from nouvelles;
  end if;
  if nb = 0 then return null; end if;
  select * into auteur from public.journal_auteur();
  insert into public.journal_activite (utilisateur, email, partie, action, objet, nb_lignes, detail)
  values (auteur.id, auteur.email, 'registre', act, 'prestataires_annuaire', nb, 'Annuaire des prestataires');
  return null;
end;
$$;

revoke all on function public.journaliser_annuaire() from public, anon, authenticated;

drop trigger if exists journal_annuaire_ajout on public.prestataires_annuaire;
create trigger journal_annuaire_ajout after insert on public.prestataires_annuaire
  referencing new table as nouvelles for each statement execute function public.journaliser_annuaire();
drop trigger if exists journal_annuaire_modification on public.prestataires_annuaire;
create trigger journal_annuaire_modification after update on public.prestataires_annuaire
  referencing old table as anciennes new table as nouvelles for each statement execute function public.journaliser_annuaire();
drop trigger if exists journal_annuaire_suppression on public.prestataires_annuaire;
create trigger journal_annuaire_suppression after delete on public.prestataires_annuaire
  referencing old table as anciennes for each statement execute function public.journaliser_annuaire();

commit;
