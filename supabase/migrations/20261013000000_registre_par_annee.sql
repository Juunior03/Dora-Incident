-- Registre d'information par année
--
-- Le registre est tenu année par année (situation arrêtée au 31 décembre). Chaque ligne des
-- tableaux ri_* porte son année ; les années sont indépendantes les unes des autres.
--   - public.registre_annees : années existantes et leur statut (ouvert, clôturé) ;
--   - les données déjà saisies deviennent le registre 2025 ;
--   - clés et liens entre tableaux incluent l'année : une ligne ne se rattache qu'à des lignes
--     de la même année (mêmes règles qu'avant, transformées automatiquement) ;
--   - une année clôturée est en lecture seule : la base refuse toute modification de ses lignes ;
--   - ri_creer_annee() crée une année, vierge ou copiée d'une autre ; ri_cloturer_annee() et
--     ri_rouvrir_annee() changent son statut (gestionnaire du registre uniquement, à son initiative) ;
--   - le rapport d'anomalies porte sur une année : ri_anomalies(p_annee), la plus récente par défaut ;
--   - le journal d'activité indique l'année concernée et trace création, clôture et réouverture ;
--   - vider un tableau pour une année efface les lignes en attente de cette année seulement.
-- Une ligne insérée sans année (ex. depuis le Studio) est rattachée à la plus récente année ouverte.
-- Migration idempotente : elle peut être rejouée sans erreur.
-- Retour arrière : supabase/rollback/20261013000000_registre_par_annee_rollback.sql (ne garde que 2025)

begin;

set local client_min_messages = warning;

-- ---------------------------------------------------------------------------
-- Années
-- ---------------------------------------------------------------------------
create table if not exists public.registre_annees (
  annee       smallint primary key check (annee between 2020 and 2100),
  statut      text not null default 'ouvert' check (statut in ('ouvert', 'cloture')),
  cree_le     timestamptz not null default now(),
  cree_par    uuid,
  cloture_le  timestamptz,
  cloture_par uuid
);

comment on table public.registre_annees is
  'Années du registre d''information (situation au 31 décembre) : ouvert = modifiable, cloture = lecture seule';

insert into public.registre_annees (annee) values (2025) on conflict (annee) do nothing;

alter table public.registre_annees enable row level security;
revoke all on public.registre_annees from public, anon, authenticated;
grant select on public.registre_annees to authenticated;
drop policy if exists registre_annees_lecture on public.registre_annees;
create policy registre_annees_lecture on public.registre_annees for select to authenticated
  using (public.current_registre_role() is not null);

-- ---------------------------------------------------------------------------
-- Colonne annee sur les tableaux du registre (données existantes : 2025)
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['ri_teneur_registre', 'ri_entites', 'ri_succursales', 'ri_prestataires',
                           'ri_fonctions', 'ri_contrats', 'ri_contrats_services', 'ri_accords_intragroupe',
                           'ri_signataires_reception', 'ri_signataires_fourniture', 'ri_sous_traitance',
                           'ri_evaluations', 'ri_definitions', 'ri_import_rejets'] loop
    if not exists (select 1 from pg_attribute where attrelid = format('public.%I', t)::regclass
                     and attname = 'annee' and not attisdropped) then
      execute format('alter table public.%I add column annee smallint', t);
      execute format('update public.%I set annee = 2025', t);
      execute format('alter table public.%I alter column annee set not null', t);
      execute format('alter table public.%I add constraint %I foreign key (annee) '
                     'references public.registre_annees (annee)', t, t || '_annee_fkey');
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Clés et liens : l'année est ajoutée en tête de chaque clé primaire, contrainte d'unicité et
-- clé étrangère entre tableaux du registre (mêmes colonnes et mêmes règles, avec l'année)
-- ---------------------------------------------------------------------------
do $$
declare
  c record;
  liens text[] := '{}';
  def text;
  i int;
begin
  -- 1. Liens entre tableaux du registre, mis de côté puis supprimés
  for c in
    select con.conname, con.conrelid::regclass as tbl, pg_get_constraintdef(con.oid) as def
      from pg_constraint con
     where con.contype = 'f'
       and con.conrelid::regclass::text ~ '^ri_' and con.confrelid::regclass::text ~ '^ri_'
       and pg_get_constraintdef(con.oid) !~ '\mannee\M'
  loop
    liens := liens || array[c.tbl::text, c.conname, c.def];
    execute format('alter table %s drop constraint %I', c.tbl, c.conname);
  end loop;

  -- 2. Clés primaires et contraintes d'unicité recréées avec l'année
  --    (sauf la clé technique des lignes en attente, un identifiant unique)
  for c in
    select con.conname, con.conrelid::regclass as tbl, con.contype, pg_get_constraintdef(con.oid) as def
      from pg_constraint con
     where con.contype in ('p', 'u')
       and con.conrelid::regclass::text ~ '^ri_'
       and pg_get_constraintdef(con.oid) !~ '\mannee\M'
       and not (con.conrelid = 'public.ri_import_rejets'::regclass and con.contype = 'p')
     order by con.contype -- clés primaires d'abord
  loop
    execute format('alter table %s drop constraint %I', c.tbl, c.conname);
    execute format('alter table %s add constraint %I %s', c.tbl, c.conname,
                   regexp_replace(c.def, '^(PRIMARY KEY|UNIQUE) \(', '\1 (annee, '));
  end loop;

  -- 3. Liens recréés avec l'année des deux côtés
  for i in 1 .. coalesce(array_length(liens, 1), 0) / 3 loop
    def := regexp_replace(liens[3 * i], '^FOREIGN KEY \(', 'FOREIGN KEY (annee, ');
    def := regexp_replace(def, 'REFERENCES ([^(]+)\(', 'REFERENCES \1(annee, ');
    execute format('alter table %s add constraint %I %s', liens[3 * i - 2], liens[3 * i - 1], def);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Année des lignes : rattachement par défaut et protection des années clôturées
-- ---------------------------------------------------------------------------
create or replace function public.ri_controle_annee()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  a smallint;
begin
  if tg_op = 'INSERT' and new.annee is null then
    select coalesce(max(annee) filter (where statut = 'ouvert'), max(annee))
      into new.annee from public.registre_annees;
  end if;
  for a in select x from unnest(case tg_op when 'INSERT' then array[new.annee]
                                           when 'UPDATE' then array[old.annee, new.annee]
                                           else array[old.annee] end) x loop
    if exists (select 1 from public.registre_annees where annee = a and statut = 'cloture') then
      raise exception 'Le registre % est clôturé : il ne peut plus être modifié. Le gestionnaire du registre peut le rouvrir si une correction est nécessaire.', a
        using errcode = 'P0001';
    end if;
  end loop;
  return case tg_op when 'DELETE' then old else new end;
end;
$$;

revoke all on function public.ri_controle_annee() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['ri_teneur_registre', 'ri_entites', 'ri_succursales', 'ri_prestataires',
                           'ri_fonctions', 'ri_contrats', 'ri_contrats_services', 'ri_accords_intragroupe',
                           'ri_signataires_reception', 'ri_signataires_fourniture', 'ri_sous_traitance',
                           'ri_evaluations', 'ri_definitions', 'ri_import_rejets'] loop
    execute format('drop trigger if exists controle_annee on public.%I', t);
    execute format('create trigger controle_annee before insert or update or delete on public.%I '
                   'for each row execute function public.ri_controle_annee()', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Création, clôture et réouverture d'une année (gestionnaire du registre)
-- ---------------------------------------------------------------------------
create or replace function public.ri_creer_annee(p_annee smallint, p_depuis smallint default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  t text;
  colonnes text;
  valeurs text;
begin
  if public.current_registre_role() is distinct from 'gestionnaire' then
    raise exception 'Seul un gestionnaire du registre peut créer une année.' using errcode = '42501';
  end if;
  if exists (select 1 from public.registre_annees where annee = p_annee) then
    raise exception 'Le registre % existe déjà.', p_annee using errcode = 'P0001';
  end if;
  if p_depuis is not null and not exists (select 1 from public.registre_annees where annee = p_depuis) then
    raise exception 'Le registre % n''existe pas : il ne peut pas servir de modèle.', p_depuis using errcode = 'P0001';
  end if;

  insert into public.registre_annees (annee, cree_par) values (p_annee, auth.uid());

  if p_depuis is not null then
    -- Copie dans l'ordre des dépendances ; les identifiants sont conservés, les lignes de la
    -- nouvelle année se rattachent donc entre elles comme dans l'année copiée.
    -- Les lignes en attente d'import ne sont pas copiées : elles concernent l'année d'origine.
    foreach t in array array['ri_teneur_registre', 'ri_entites', 'ri_succursales', 'ri_prestataires',
                             'ri_fonctions', 'ri_contrats', 'ri_contrats_services', 'ri_accords_intragroupe',
                             'ri_signataires_reception', 'ri_signataires_fourniture', 'ri_sous_traitance',
                             'ri_evaluations', 'ri_definitions'] loop
      select string_agg(quote_ident(attname), ', ' order by attnum),
             string_agg(case when attname = 'annee' then '$1' else quote_ident(attname) end, ', ' order by attnum)
        into colonnes, valeurs
        from pg_attribute
       where attrelid = format('public.%I', t)::regclass and attnum > 0 and not attisdropped and attgenerated = '';
      execute format('insert into public.%I (%s) select %s from public.%I where annee = $2', t, colonnes, valeurs, t)
        using p_annee, p_depuis;
    end loop;
  end if;
end;
$$;

create or replace function public.ri_cloturer_annee(p_annee smallint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.current_registre_role() is distinct from 'gestionnaire' then
    raise exception 'Seul un gestionnaire du registre peut clôturer une année.' using errcode = '42501';
  end if;
  update public.registre_annees set statut = 'cloture', cloture_le = now(), cloture_par = auth.uid()
   where annee = p_annee and statut = 'ouvert';
  if not found then
    raise exception 'Le registre % n''existe pas ou est déjà clôturé.', p_annee using errcode = 'P0001';
  end if;
end;
$$;

create or replace function public.ri_rouvrir_annee(p_annee smallint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.current_registre_role() is distinct from 'gestionnaire' then
    raise exception 'Seul un gestionnaire du registre peut rouvrir une année.' using errcode = '42501';
  end if;
  update public.registre_annees set statut = 'ouvert', cloture_le = null, cloture_par = null
   where annee = p_annee and statut = 'cloture';
  if not found then
    raise exception 'Le registre % n''existe pas ou n''est pas clôturé.', p_annee using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function public.ri_creer_annee(smallint, smallint), public.ri_cloturer_annee(smallint),
                       public.ri_rouvrir_annee(smallint) from public, anon;
grant execute on function public.ri_creer_annee(smallint, smallint), public.ri_cloturer_annee(smallint),
                          public.ri_rouvrir_annee(smallint) to authenticated;

-- ---------------------------------------------------------------------------
-- Vider un tableau pour une année efface les lignes en attente de cette année
-- (un TRUNCATE vide toutes les années : toutes les lignes en attente du tableau sont effacées)
-- ---------------------------------------------------------------------------
create or replace function public.ri_effacer_attente_si_vide()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'TRUNCATE' then
    delete from public.ri_import_rejets where section = tg_argv[0];
    return null;
  end if;
  execute format(
    'delete from public.ri_import_rejets r where r.section = $1 and r.annee in ('
    || 'select distinct a.annee from anciennes a '
    || 'where not exists (select 1 from %I.%I t where t.annee = a.annee))', tg_table_schema, tg_table_name)
    using tg_argv[0];
  return null;
end;
$$;

revoke all on function public.ri_effacer_attente_si_vide() from public, anon, authenticated;

do $$
declare
  t record;
begin
  for t in select * from (values
      ('ri_teneur_registre', 'teneur'), ('ri_entites', 'entites'), ('ri_succursales', 'succursales'),
      ('ri_prestataires', 'prestataires'), ('ri_fonctions', 'fonctions'), ('ri_contrats', 'contrats'),
      ('ri_contrats_services', 'services'), ('ri_sous_traitance', 'sous_traitance'),
      ('ri_evaluations', 'evaluations'), ('ri_accords_intragroupe', 'intragroupe'),
      ('ri_signataires_reception', 'signataires_reception'),
      ('ri_signataires_fourniture', 'signataires_fourniture'), ('ri_definitions', 'definitions')
    ) v(tbl, section)
  loop
    execute format('drop trigger if exists effacer_attente_si_vide on public.%I', t.tbl);
    execute format('create trigger effacer_attente_si_vide after delete on public.%I '
                   'referencing old table as anciennes '
                   'for each statement execute function public.ri_effacer_attente_si_vide(%L)', t.tbl, t.section);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Journal d'activité : année concernée, création, clôture et réouverture d'une année
-- ---------------------------------------------------------------------------
do $$
declare
  nom text;
begin
  for nom in select conname from pg_constraint
              where conrelid = 'public.journal_activite'::regclass and contype = 'c'
                and pg_get_constraintdef(oid) like '%action%' loop
    execute format('alter table public.journal_activite drop constraint %I', nom);
  end loop;
end;
$$;
alter table public.journal_activite add constraint journal_activite_action_check
  check (action in ('creation', 'modification', 'validation', 'reclassement', 'commentaire',
                    'ajout', 'suppression', 'cloture', 'reouverture'));

create or replace function public.journaliser_registre()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  auteur record;
  nb integer;
  annees text;
  act text := case tg_op when 'INSERT' then 'ajout' when 'UPDATE' then 'modification' else 'suppression' end;
begin
  if tg_op = 'DELETE' then
    select count(*), string_agg(distinct annee::text, ', ') into nb, annees from anciennes;
  else
    select count(*), string_agg(distinct annee::text, ', ') into nb, annees from nouvelles;
  end if;
  if nb = 0 then return null; end if;
  select * into auteur from public.journal_auteur();
  insert into public.journal_activite (utilisateur, email, partie, action, objet, nb_lignes, detail)
  values (auteur.id, auteur.email, 'registre', act, tg_table_name, nb, 'Registre ' || annees);
  return null;
end;
$$;

create or replace function public.journaliser_annee()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  auteur record;
  act text;
begin
  if tg_op = 'INSERT' then act := 'creation';
  elsif new.statut = 'cloture' and old.statut = 'ouvert' then act := 'cloture';
  elsif new.statut = 'ouvert' and old.statut = 'cloture' then act := 'reouverture';
  else return null;
  end if;
  select * into auteur from public.journal_auteur();
  insert into public.journal_activite (utilisateur, email, partie, action, objet, detail)
  values (auteur.id, auteur.email, 'registre', act, 'registre_annees', 'Registre ' || new.annee);
  return null;
end;
$$;

revoke all on function public.journaliser_annee() from public, anon, authenticated;
drop trigger if exists journal_annee on public.registre_annees;
create trigger journal_annee after insert or update on public.registre_annees
  for each row execute function public.journaliser_annee();

-- ---------------------------------------------------------------------------
-- Rapport d'anomalies d'une année
-- ---------------------------------------------------------------------------
drop function if exists public.ri_anomalies();
drop function if exists public.ri_anomalies_registre();

create or replace function public.ri_anomalies_registre(p_annee smallint)
returns table (
  gravite   text,
  modele    text,
  colonne   text,
  section   text,
  reference text,
  message   text
)
language sql
stable
security invoker
set search_path = ''
as $$
  with
  -- Tableaux de l'année demandée : tous les contrôles portent sur cette seule année
  an_ri_contrats as (select * from public.ri_contrats where annee = p_annee),
  an_ri_contrats_services as (select * from public.ri_contrats_services where annee = p_annee),
  an_ri_definitions as (select * from public.ri_definitions where annee = p_annee),
  an_ri_entites as (select * from public.ri_entites where annee = p_annee),
  an_ri_evaluations as (select * from public.ri_evaluations where annee = p_annee),
  an_ri_fonctions as (select * from public.ri_fonctions where annee = p_annee),
  an_ri_prestataires as (select * from public.ri_prestataires where annee = p_annee),
  an_ri_signataires_fourniture as (select * from public.ri_signataires_fourniture where annee = p_annee),
  an_ri_signataires_reception as (select * from public.ri_signataires_reception where annee = p_annee),
  an_ri_sous_traitance as (select * from public.ri_sous_traitance where annee = p_annee),
  an_ri_succursales as (select * from public.ri_succursales where annee = p_annee),
  an_ri_teneur_registre as (select * from public.ri_teneur_registre where annee = p_annee),
  teneur as (select * from an_ri_teneur_registre limit 1),
  services as (
    select s.*, f.criticite, f.nom as fonction_nom, p.code as prestataire_code, p.nom_latin as prestataire_nom
    from an_ri_contrats_services s
    join an_ri_fonctions f on f.identifiant = s.fonction_id
    join an_ri_prestataires p on p.id = s.prestataire_id
  ),
  -- Services qui soutiennent une fonction critique ou importante (B_06.01.0050 = Oui)
  critiques as (select * from services where criticite = 1),
  -- Prestataires intra-groupe : identifiés par le LEI d'une entité du périmètre
  intragroupe as (
    select p.id
    from an_ri_prestataires p
    join an_ri_entites e on e.lei = p.code
    where p.type_code = 'LEI'
  ),
  -- Pays de l'Espace économique européen (préfixe d'un EUID)
  eee(pays) as (
    select unnest(array['AT','BE','BG','CY','CZ','DE','DK','EE','ES','FI','FR','GR','HR','HU','IE',
                        'IT','LT','LU','LV','MT','NL','PL','PT','RO','SE','SI','SK','IS','LI','NO'])
  ),
  anomalies (gravite, modele, colonne, section, reference, message) as (

    -- B_01.01 : entité tenant le registre
    select 'bloquant', 'B_01.01', null, 'teneur', null,
           'L''entité qui tient le registre n''est pas renseignée. Complétez le tableau '
           || '« Entité tenant le registre ».'
    where not exists (select 1 from an_ri_teneur_registre)

    union all
    select 'bloquant', 'B_01.01', '0050', 'teneur', t.lei,
           'L''autorité compétente à laquelle le registre est remis n''est pas indiquée (ex. ACPR). '
           || 'Elle est obligatoire pour toute remise : complétez « Entité tenant le registre ».'
    from teneur t
    where nullif(btrim(t.autorite_competente), '') is null

    -- B_01.02 : entités du périmètre
    union all
    select 'bloquant', 'B_01.02', null, 'entites', null,
           'Aucune entité n''est déclarée dans le périmètre du registre. Ajoutez au moins votre propre '
           || 'entité dans « Entités du périmètre ».'
    where not exists (select 1 from an_ri_entites)

    union all
    select 'avertissement', 'B_01.02', '0010', 'entites', t.lei,
           'L''entité qui tient le registre ne figure pas dans « Entités du périmètre ». Ajoutez-la, '
           || 'sauf si elle tient le registre pour le compte d''une autre entité financière.'
    from teneur t
    where exists (select 1 from an_ri_entites)
      and not exists (select 1 from an_ri_entites e where e.lei = t.lei)

    union all
    select 'avertissement', 'B_01.02', '0070', 'entites', e.lei,
           'La date de dernière mise à jour (' || to_char(e.date_derniere_maj, 'DD/MM/YYYY') || ') est postérieure à '
           || 'aujourd''hui. Corrigez-la avec la date réelle de la dernière mise à jour des informations.'
    from an_ri_entites e
    where e.date_derniere_maj > current_date

    union all
    select 'avertissement', 'B_01.02', '0080', 'entites', e.lei,
           'La date d''intégration dans le registre (' || to_char(e.date_integration, 'DD/MM/YYYY') || ') est postérieure '
           || 'à aujourd''hui. Vérifiez cette date.'
    from an_ri_entites e
    where e.date_integration > current_date

    -- B_01.03 : succursales situées hors du pays d'origine
    union all
    select 'avertissement', 'B_01.03', '0040', 'succursales', b.code,
           'La succursale « ' || b.nom || ' » est dans le même pays (' || b.pays || ') que son siège. '
           || 'Le registre ne recense que les succursales situées hors du pays d''origine : vérifiez le pays, '
           || 'ou supprimez-la.'
    from an_ri_succursales b
    join an_ri_entites e on e.lei = b.lei_siege
    where b.pays = e.pays

    union all
    select 'avertissement', 'B_01.03', '0010', 'succursales', b.code,
           'Le code de la succursale « ' || b.nom || ' » est le LEI de son siège. Utilisez le LEI propre à '
           || 'la succursale s''il existe, sinon un code interne qui la distingue.'
    from an_ri_succursales b
    where b.code = b.lei_siege

    -- B_02.01.0040 : monnaie des états financiers
    union all
    select 'bloquant', 'B_02.01', '0040', 'contrats', c.reference,
           'Les dépenses de ce contrat sont exprimées en ' || c.monnaie || ' alors que les états '
           || 'financiers de l''entité sont en ' || e.monnaie || '. Le règlement impose la monnaie des états '
           || 'financiers : convertissez le montant et changez la monnaie.'
    from an_ri_contrats c
    cross join teneur t
    join an_ri_entites e on e.lei = t.lei
    where e.monnaie is not null and c.monnaie <> e.monnaie

    -- B_02.01 : contrats sans détail en B_02.02
    union all
    select 'bloquant', 'B_02.02', '0010', 'services', c.reference,
           'Ce contrat n''a aucun service rattaché. Ajoutez-le dans « Services contractés » en '
           || 'indiquant l''entité utilisatrice, le prestataire, la fonction soutenue et le type de service.'
    from an_ri_contrats c
    where c.type_accord in (1, 3)
      and not exists (select 1 from an_ri_contrats_services s where s.reference_contrat = c.reference)

    union all
    select 'avertissement', 'B_02.02', '0010', 'services', c.reference,
           'Cet accord général n''a ni service rattaché, ni accord ultérieur. Ajoutez un service dans '
           || '« Services contractés » ou rattachez-lui un accord ultérieur dans « Contrats ».'
    from an_ri_contrats c
    where c.type_accord = 2
      and not exists (select 1 from an_ri_contrats_services s where s.reference_contrat = c.reference)
      and not exists (select 1 from an_ri_contrats u where u.reference_general = c.reference)

    -- B_03.01 : entité signataire
    union all
    select 'bloquant', 'B_03.01', '0020', 'signataires_reception', c.reference,
           'Aucune entité n''est indiquée comme signataire de ce contrat. Ajoutez-la dans « Signataires '
           || '(réception) » : pour un registre individuel, c''est votre propre entité.'
    from an_ri_contrats c
    where not exists (select 1 from an_ri_signataires_reception r where r.reference_contrat = c.reference)

    -- B_03.03 : contrat conclu avec une entité du groupe
    union all
    select distinct 'avertissement', 'B_03.03', '0020', 'signataires_fourniture', s.reference_contrat,
           'Le prestataire « ' || s.prestataire_nom || ' » fait partie du groupe. Indiquez l''entité du '
           || 'groupe qui fournit le service dans « Signataires (fourniture intra-groupe) ».'
    from services s
    where s.prestataire_id in (select id from intragroupe)
      and not exists (select 1 from an_ri_signataires_fourniture f where f.reference_contrat = s.reference_contrat)

    -- B_02.02 : informations obligatoires lorsque le service soutient une fonction critique.
    -- Une seule anomalie par service, qui liste les champs manquants ; la colonne contient leurs
    -- codes séparés par des virgules (ex. « 0100,0120 ») pour que l'écran les signale tous.
    union all
    select 'bloquant', 'B_02.02', string_agg(m.colonne, ',' order by m.colonne), 'services',
           c.reference_contrat || ' / ' || c.prestataire_code || ' / ' || c.fonction_id || ' / ' || c.type_service,
           'Ce service soutient la fonction critique ou importante « ' || c.fonction_nom || ' » ('
           || c.fonction_id || ') : '
           || case when count(*) > 1 then 'ces informations sont obligatoires et manquent : '
                   else 'cette information est obligatoire et manque : ' end
           || string_agg(m.libelle, ', ' order by m.colonne)
           || '. Complétez-' || case when count(*) > 1 then 'les' else 'la' end || ' dans « Services contractés ».'
    from critiques c
    cross join lateral (values
      ('0100', 'délai de préavis de l''entité',      c.preavis_entite_jours is null),
      ('0110', 'délai de préavis du prestataire',    c.preavis_prestataire_jours is null),
      ('0120', 'pays du droit applicable',           c.pays_droit_applicable is null),
      ('0130', 'pays de fourniture des services',    c.pays_fourniture is null),
      ('0140', 'stockage de données (oui ou non)',   c.stockage_donnees is null),
      ('0170', 'sensibilité des données',            c.stockage_donnees is true and c.sensibilite_donnees is null),
      ('0180', 'niveau de dépendance',               c.niveau_dependance is null)
    ) as m(colonne, libelle, manquant)
    where m.manquant
    group by c.reference_contrat, c.prestataire_code, c.fonction_id, c.fonction_nom, c.type_service, c.id

    -- B_02.02.0090 : motif de fin
    union all
    select 'bloquant', 'B_02.02', '0090', 'services',
           s.reference_contrat || ' / ' || s.prestataire_code || ' / ' || s.type_service,
           'La date de fin (' || to_char(s.date_fin, 'DD/MM/YYYY') || ') est passée. Si le contrat a été '
           || 'reconduit, indiquez la nouvelle date de reconduction ; sinon, indiquez le motif de fin.'
    from services s
    where s.date_fin < current_date and s.motif_fin is null

    union all
    select 'avertissement', 'B_02.02', '0090', 'services',
           s.reference_contrat || ' / ' || s.prestataire_code || ' / ' || s.type_service,
           'Un motif de fin est indiqué alors que le service est toujours en cours ('
           || case when s.date_fin = '9999-12-31' then 'sans date de fin'
                   else 'fin prévue le ' || to_char(s.date_fin, 'DD/MM/YYYY') end
           || '). Retirez le motif ou corrigez la date de fin.'
    from services s
    where s.motif_fin is not null and s.date_fin >= current_date

    union all
    select 'avertissement', 'B_02.02', '0160', 'services',
           s.reference_contrat || ' / ' || s.prestataire_code || ' / ' || s.type_service,
           'Des données sont stockées mais aucun pays de traitement n''est indiqué. Renseignez les pays '
           || 'où le prestataire traite les données (obligatoire si le service en traite).'
    from services s
    where s.stockage_donnees is true and coalesce(cardinality(s.pays_traitement), 0) = 0

    -- B_05.01 : prestataires
    union all
    select distinct 'bloquant', 'B_05.01', '0100', 'prestataires', s.prestataire_code,
           'Les dépenses annuelles du prestataire « ' || s.prestataire_nom || ' » ne sont pas renseignées. '
           || 'Elles sont obligatoires pour un prestataire qui fournit directement un service.'
    from services s
    join an_ri_prestataires p on p.id = s.prestataire_id
    where p.depenses_annuelles is null

    union all
    select 'bloquant', 'B_05.01', m.colonne, 'prestataires', p.code,
           'L''EUID « ' || m.code || ' » est mal formé : il doit commencer par le code d''un pays '
           || 'européen et contenir un point, par exemple FRRCS.123456789.'
    from an_ri_prestataires p
    cross join lateral (values ('0010', p.type_code, p.code), ('0030', p.type_code_supp, p.code_supp))
      as m(colonne, type_code, code)
    where m.type_code = 'EUID'
      and (position('.' in m.code) = 0 or left(m.code, 2) not in (select pays from eee))

    union all
    select 'bloquant', 'B_05.01', '0020', 'prestataires', p.code,
           'Le prestataire « ' || p.nom_latin || ' » a son siège hors de l''Union (' || p.pays_siege || ') : '
           || 'il doit être identifié par son LEI, l''EUID n''étant possible que pour une société européenne.'
    from an_ri_prestataires p
    where p.type_code = 'EUID' and p.pays_siege not in (select pays from eee)

    union all
    select 'bloquant', 'B_05.01', '0090', 'prestataires', p.code,
           'Les dépenses de ce prestataire sont exprimées en ' || p.monnaie || ' alors que les états '
           || 'financiers de l''entité sont en ' || e.monnaie || '. Le règlement impose la monnaie des états '
           || 'financiers : convertissez le montant et changez la monnaie.'
    from an_ri_prestataires p
    cross join teneur t
    join an_ri_entites e on e.lei = t.lei
    where p.monnaie is not null and e.monnaie is not null and p.monnaie <> e.monnaie

    union all
    select 'information', 'B_05.01', '0010', 'prestataires', p.code,
           'Le prestataire « ' || p.nom_latin || ' » n''est rattaché à aucun service, sous-traitance ou '
           || 'filiale. Rattachez-le, ou supprimez-le s''il n''est plus utilisé.'
    from an_ri_prestataires p
    where not exists (select 1 from an_ri_contrats_services s where s.prestataire_id = p.id)
      and not exists (select 1 from an_ri_sous_traitance t where p.id in (t.prestataire_id, t.destinataire_id))
      and not exists (select 1 from an_ri_prestataires f where f.mere_ultime_id = p.id)

    -- B_05.02 : chaîne de sous-traitance
    union all
    select 'bloquant', 'B_05.02', '0010', 'sous_traitance', t.reference_contrat || ' / ' || t.type_service,
           'Aucun service contracté ne correspond à cette sous-traitance (même contrat et même type de '
           || 'service). Corrigez le contrat ou le type de service, ou déclarez d''abord le service.'
    from an_ri_sous_traitance t
    where not exists (select 1 from an_ri_contrats_services s
                      where s.reference_contrat = t.reference_contrat and s.type_service = t.type_service)

    union all
    select 'bloquant', 'B_05.02', '0060', 'sous_traitance', t.reference_contrat || ' / ' || t.type_service,
           case when t.rang = 2
             then 'Au rang 2, « Prestataire qui lui sous-traite » doit être le prestataire direct du '
                  || 'service, celui du contrat.'
             else 'Au rang ' || t.rang || ', « Prestataire qui lui sous-traite » doit être un sous-traitant '
                  || 'déclaré au rang ' || (t.rang - 1) || ' pour le même contrat et le même type de service.'
           end
    from an_ri_sous_traitance t
    where exists (select 1 from an_ri_contrats_services s
                  where s.reference_contrat = t.reference_contrat and s.type_service = t.type_service)
      and not (
        (t.rang = 2 and exists (select 1 from an_ri_contrats_services s
                                where s.reference_contrat = t.reference_contrat
                                  and s.type_service = t.type_service
                                  and s.prestataire_id = t.destinataire_id))
        or (t.rang > 2 and exists (select 1 from an_ri_sous_traitance u
                                   where u.reference_contrat = t.reference_contrat
                                     and u.type_service = t.type_service
                                     and u.prestataire_id = t.destinataire_id
                                     and u.rang = t.rang - 1))
      )

    -- B_06.01 : fonctions
    union all
    select 'avertissement', 'B_06.01', '0070', 'fonctions', f.identifiant,
           'La fonction est indiquée comme évaluée mais sa date d''évaluation est le 31/12/9999, qui '
           || 'signifie « jamais évaluée ». Renseignez la date de la dernière évaluation.'
    from an_ri_fonctions f
    where f.criticite in (1, 2) and f.date_derniere_evaluation = '9999-12-31'

    union all
    select 'avertissement', 'B_06.01', '0070', 'fonctions', f.identifiant,
           'La criticité est « Évaluation non réalisée » alors qu''une date d''évaluation est indiquée ('
           || to_char(f.date_derniere_evaluation, 'DD/MM/YYYY') || '). Corrigez la criticité ou la date.'
    from an_ri_fonctions f
    where f.criticite = 3 and f.date_derniere_evaluation <> '9999-12-31'

    union all
    select 'information', 'B_06.01', '0010', 'fonctions', f.identifiant,
           'La fonction « ' || f.nom || ' » n''est soutenue par aucun service contracté. Rattachez-la à '
           || 'un service, ou supprimez-la si elle ne dépend d''aucun prestataire TIC.'
    from an_ri_fonctions f
    where not exists (select 1 from an_ri_contrats_services s where s.fonction_id = f.identifiant)

    -- B_07.01 : évaluations des services soutenant une fonction critique
    union all
    select distinct 'bloquant', 'B_07.01', '0010', 'evaluations',
           c.reference_contrat || ' / ' || c.prestataire_code || ' / ' || c.type_service,
           'Ce service soutient une fonction critique ou importante : son évaluation est obligatoire. '
           || 'Ajoutez-la dans « Évaluations des services ».'
    from critiques c
    where not exists (select 1 from an_ri_evaluations v
                      where v.reference_contrat = c.reference_contrat
                        and v.prestataire_id = c.prestataire_id
                        and v.type_service = c.type_service)

    union all
    select distinct 'bloquant', 'B_07.01', '0010', 'evaluations',
           c.reference_contrat || ' / ' || sp.code || ' / ' || c.type_service,
           'Le prestataire direct « ' || c.prestataire_nom || ' » fait partie du groupe : le premier '
           || 'sous-traitant hors groupe, « ' || sp.nom_latin || ' », doit aussi être évalué. Ajoutez son '
           || 'évaluation dans « Évaluations des services ».'
    from critiques c
    join an_ri_sous_traitance t
      on t.reference_contrat = c.reference_contrat and t.type_service = c.type_service
     and t.rang = 2 and t.destinataire_id = c.prestataire_id
    join an_ri_prestataires sp on sp.id = t.prestataire_id
    where c.prestataire_id in (select id from intragroupe)
      and t.prestataire_id not in (select id from intragroupe)
      and not exists (select 1 from an_ri_evaluations v
                      where v.reference_contrat = c.reference_contrat
                        and v.prestataire_id = t.prestataire_id
                        and v.type_service = c.type_service)

    union all
    select 'avertissement', 'B_07.01', '0110', 'evaluations',
           v.reference_contrat || ' / ' || p.code || ' / ' || v.type_service,
           'La recherche d''autres prestataires est indiquée « non réalisée ». Pour un service qui soutient '
           || 'une fonction critique ou importante, le règlement exige qu''elle soit faite : mettez-la à jour.'
    from an_ri_evaluations v
    join an_ri_prestataires p on p.id = v.prestataire_id
    where v.autres_prestataires = 7

    union all
    select 'avertissement', 'B_07.01', '0010', 'evaluations',
           v.reference_contrat || ' / ' || p.code || ' / ' || v.type_service,
           'Cette évaluation ne correspond à aucun service contracté (même contrat, prestataire et type '
           || 'de service). Corrigez-la ou supprimez-la.'
    from an_ri_evaluations v
    join an_ri_prestataires p on p.id = v.prestataire_id
    where not exists (select 1 from an_ri_contrats_services s
                      where s.reference_contrat = v.reference_contrat
                        and s.prestataire_id = v.prestataire_id
                        and s.type_service = v.type_service)

    union all
    select 'bloquant', 'B_07.01', '0090', 'evaluations',
           v.reference_contrat || ' / ' || p.code || ' / ' || v.type_service,
           'Indiquez la possibilité de réintégration : elle est obligatoire quand le prestataire est '
           || 'extérieur au groupe.'
    from an_ri_evaluations v
    join an_ri_prestataires p on p.id = v.prestataire_id
    where v.reintegration is null
      and v.prestataire_id not in (select id from intragroupe)

    -- B_99.01 : définitions internes des options utilisées
    union all
    select 'avertissement', 'B_99.01', d.colonne, 'definitions', null,
           'Les options de « ' || d.libelle || ' » ne sont pas définies. Expliquez dans « Définitions '
           || 'internes » ce que chaque option signifie dans votre entité : l''autorité le demande.'
    from (values
      ('B_02.01.0020', 'type d''accord contractuel',     exists (select 1 from an_ri_contrats)),
      ('B_02.02.0170', 'sensibilité des données',        exists (select 1 from an_ri_contrats_services where sensibilite_donnees is not null)),
      ('B_06.01.0110', 'incidence de l''interruption',   exists (select 1 from an_ri_fonctions)),
      ('B_07.01.0050', 'substituabilité',                exists (select 1 from an_ri_evaluations)),
      ('B_07.01.0090', 'possibilité de réintégration',   exists (select 1 from an_ri_evaluations where reintegration is not null)),
      ('B_07.01.0100', 'incidence de la cessation',      exists (select 1 from an_ri_evaluations))
    ) as d(colonne, libelle, utilisee)
    where d.utilisee
      and not exists (select 1 from an_ri_definitions x where x.colonne = d.colonne)
  )
  select a.gravite, a.modele, a.colonne, a.section, a.reference, a.message
  from anomalies a
  order by case a.gravite when 'bloquant' then 1 when 'avertissement' then 2 else 3 end,
           a.modele, a.reference nulls first, a.colonne
$$;

create or replace function public.ri_anomalies(p_annee smallint default null)
returns table (
  gravite       text,
  modele        text,
  colonne       text,
  section       text,
  reference     text,
  message       text,
  rejet_id      uuid,
  rejet_donnees jsonb
)
language sql
stable
set search_path = ''
as $$
  with annee_choisie as (
    select coalesce(p_annee, (select max(annee) from public.registre_annees)) as annee
  )
  select * from (
    select 'bloquant', r.modele, null::text, r.section, r.reference,
           'Ligne du fichier Excel'
             || coalesce(' (onglet ' || r.onglet || coalesce(', ligne ' || r.ligne, '') || ')', '')
             || ' non reprise dans le registre : ' || rtrim(r.motif, '. ')
             || '. Cliquez sur « Compléter la ligne » pour la corriger.',
           r.id, r.donnees
    from public.ri_import_rejets r
    where r.annee = (select annee from annee_choisie)
    union all
    select a.gravite, a.modele, a.colonne, a.section, a.reference, a.message, null::uuid, null::jsonb
    from public.ri_anomalies_registre((select annee from annee_choisie)) a
  ) x(gravite, modele, colonne, section, reference, message, rejet_id, rejet_donnees)
  -- Sans accès au registre : aucun résultat (les tables vides produiraient de fausses anomalies)
  where public.current_registre_role() is not null
  order by case x.gravite when 'bloquant' then 1 when 'avertissement' then 2 else 3 end,
           x.rejet_id is null, x.modele, x.reference nulls first, x.colonne
$$;

revoke all on function public.ri_anomalies_registre(smallint), public.ri_anomalies(smallint) from public, anon;
grant execute on function public.ri_anomalies_registre(smallint), public.ri_anomalies(smallint) to authenticated;

commit;
