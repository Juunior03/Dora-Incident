-- Vérification après déploiement (SQL Editor, à exécuter tel quel).
-- Chaque ligne doit afficher ok = true ; les lignes « info » sont à lire.

with
tables_publiques as (
  select c.oid, c.relname, c.relrowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r'
),
fonctions_definer as (
  select p.oid, p.proname, p.proconfig
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prosecdef
)
select * from (values
  ('Tables du registre (ri_*) présentes',
     (select count(*) from tables_publiques where relname like 'ri\_%')::text, '14',
     (select count(*) from tables_publiques where relname like 'ri\_%') = 14),
  ('Tables publiques sans RLS',
     coalesce((select string_agg(relname, ', ') from tables_publiques where not relrowsecurity), 'aucune'), 'aucune',
     not exists (select 1 from tables_publiques where not relrowsecurity)),
  ('Droits du rôle anon sur les tables publiques',
     coalesce((select string_agg(distinct table_name, ', ') from information_schema.role_table_grants
               where grantee = 'anon' and table_schema = 'public'), 'aucun'), 'aucun',
     not exists (select 1 from information_schema.role_table_grants where grantee = 'anon' and table_schema = 'public')),
  ('Fonctions privilégiées exécutables par anon',
     coalesce((select string_agg(proname, ', ') from fonctions_definer where has_function_privilege('anon', oid, 'execute')), 'aucune'), 'aucune',
     not exists (select 1 from fonctions_definer where has_function_privilege('anon', oid, 'execute'))),
  ('Fonctions privilégiées sans search_path fixé',
     coalesce((select string_agg(proname, ', ') from fonctions_definer
               where not exists (select 1 from unnest(coalesce(proconfig, '{}')) x where x like 'search_path=%')), 'aucune'), 'aucune',
     not exists (select 1 from fonctions_definer
                 where not exists (select 1 from unnest(coalesce(proconfig, '{}')) x where x like 'search_path=%'))),
  ('Règles permettant de modifier public.users (rôles)',
     coalesce((select string_agg(policyname, ', ') from pg_policies
               where schemaname = 'public' and tablename = 'users' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')), 'aucune'), 'aucune',
     not exists (select 1 from pg_policies
                 where schemaname = 'public' and tablename = 'users' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL'))),
  ('Rapport d''anomalies exécutable',
     (select count(*) from public.ri_anomalies())::text || ' anomalie(s)', 'fonction appelable', true),
  ('Contrôle du domaine @actionlogement.fr (déclencheurs)',
     (select string_agg(t.tgname, ', ') from pg_trigger t join pg_proc p on p.oid = t.tgfoid
      where t.tgrelid = 'auth.users'::regclass and not t.tgisinternal and p.proname = 'check_email_domain'), 'création et modification',
     (select count(*) from pg_trigger t join pg_proc p on p.oid = t.tgfoid
      where t.tgrelid = 'auth.users'::regclass and not t.tgisinternal and p.proname = 'check_email_domain') >= 2),
  ('Création des comptes (déclencheur handle_new_user)',
     coalesce((select string_agg(t.tgname, ', ') from pg_trigger t join pg_proc p on p.oid = t.tgfoid
               where t.tgrelid = 'auth.users'::regclass and not t.tgisinternal and p.proname = 'handle_new_user'), 'ABSENT'), 'présent',
     exists (select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
             where t.tgrelid = 'auth.users'::regclass and not t.tgisinternal and p.proname = 'handle_new_user')),
  ('Rôle attribué aux nouveaux comptes',
     case when (select prosrc from pg_proc where proname = 'handle_new_user' and pronamespace = 'public'::regnamespace) like '%''auditeur''%'
          then 'auditeur' else 'autre' end, 'auditeur',
     (select prosrc from pg_proc where proname = 'handle_new_user' and pronamespace = 'public'::regnamespace) like '%''auditeur''%'),
  ('Règles du registre basées sur le rôle registre',
     (select count(*) from pg_policies where schemaname = 'public' and tablename like 'ri\_%'
        and coalesce(qual, '') || coalesce(with_check, '') like '%current_registre_role%')::text || ' / 56', '56 / 56',
     (select count(*) from pg_policies where schemaname = 'public' and tablename like 'ri\_%'
        and coalesce(qual, '') || coalesce(with_check, '') like '%current_registre_role%') = 56
     and not exists (select 1 from pg_policies where schemaname = 'public' and tablename like 'ri\_%'
        and coalesce(qual, '') || coalesce(with_check, '') like '%current_user_role%')),
  ('Journal d''activité (déclencheurs sur les déclarations et les 14 tables du registre)',
     (select count(*) from pg_trigger where not tgisinternal
        and tgname in ('journaliser_rapport', 'journaliser_commentaire', 'journal_ajout', 'journal_modification', 'journal_suppression'))::text || ' / 44', '44 / 44',
     (select count(*) from pg_trigger where not tgisinternal
        and tgname in ('journaliser_rapport', 'journaliser_commentaire', 'journal_ajout', 'journal_modification', 'journal_suppression')) = 44),
  ('Rôles en liste déroulante (types énumérés)',
     (select string_agg(attname || ' : ' || format_type(atttypid, atttypmod), ', ' order by attname) from pg_attribute
       where attrelid = 'public.users'::regclass and attname in ('role', 'role_registre')),
     'role : role_declarations, role_registre : role_registre',
     (select count(*) from pg_attribute where attrelid = 'public.users'::regclass
        and ((attname = 'role' and atttypid = to_regtype('public.role_declarations'))
          or (attname = 'role_registre' and atttypid = to_regtype('public.role_registre')))) = 2),
  ('Lignes en attente effacées quand leur tableau est vidé (déclencheurs)',
     (select count(*) from pg_trigger where not tgisinternal
        and tgname in ('effacer_attente_si_vide', 'effacer_attente_si_vide_truncate'))::text || ' / 26', '26 / 26',
     (select count(*) from pg_trigger where not tgisinternal
        and tgname in ('effacer_attente_si_vide', 'effacer_attente_si_vide_truncate')) = 26),
  ('Registre par année (colonne annee sur les 14 tableaux)',
     (select count(*) from pg_attribute where attname = 'annee' and not attisdropped
        and attrelid in (select oid from pg_class where relnamespace = 'public'::regnamespace and relname ~ '^ri_' and relkind = 'r'))::text || ' / 14', '14 / 14',
     (select count(*) from pg_attribute where attname = 'annee' and not attisdropped
        and attrelid in (select oid from pg_class where relnamespace = 'public'::regnamespace and relname ~ '^ri_' and relkind = 'r')) = 14),
  ('Années clôturées en lecture seule (déclencheurs)',
     (select count(*) from pg_trigger where not tgisinternal and tgname = 'controle_annee')::text || ' / 14', '14 / 14',
     (select count(*) from pg_trigger where not tgisinternal and tgname = 'controle_annee') = 14),
  ('info : années du registre',
     coalesce((select string_agg(annee || ' (' || case statut when 'cloture' then 'clôturé' else 'ouvert' end || ')', ', ' order by annee)
               from public.registre_annees), 'aucune'), '-',
     true),
  ('Annuaire des prestataires (table protégée, alimentée par les registres)',
     case when to_regclass('public.prestataires_annuaire') is null then 'ABSENT'
          else (select count(*) from pg_policies where tablename = 'prestataires_annuaire')::text || ' règles, '
               || (select count(*) from pg_trigger where not tgisinternal and tgname = 'vers_annuaire')::text || ' lien' end,
     '4 règles, 1 lien',
     to_regclass('public.prestataires_annuaire') is not null
     and (select count(*) from pg_policies where tablename = 'prestataires_annuaire') = 4
     and (select count(*) from pg_trigger where not tgisinternal and tgname = 'vers_annuaire') = 1),
  ('info : annuaire des prestataires',
     coalesce((select string_agg(n || ' ' || case statut when 'actif' then 'actif(s)' when 'inactif' then 'inactif(s)' else 'archivé(s)' end, ', ')
               from (select statut, count(*) n from public.prestataires_annuaire group by statut) x), 'vide'), '-',
     true),
  ('Notes personnelles visibles par leur seul auteur',
     case when to_regclass('public.registre_notes') is null then 'ABSENT'
          else coalesce((select string_agg(policyname, ', ') from pg_policies where tablename = 'registre_notes'), 'aucune règle') end,
     'notes_de_leur_auteur',
     to_regclass('public.registre_notes') is not null
     and (select relrowsecurity from pg_class where oid = to_regclass('public.registre_notes'))
     and (select count(*) from pg_policies where tablename = 'registre_notes') = 1
     and exists (select 1 from pg_policies where tablename = 'registre_notes' and qual like '%auth.uid()%')),
  ('Signataires (réception) rattachés automatiquement aux nouveaux contrats',
     (select count(*) from pg_trigger where not tgisinternal and tgname = 'signataire_par_defaut'
        and tgrelid = 'public.ri_contrats'::regclass)::text || ' déclencheur',
     '1 déclencheur',
     (select count(*) from pg_trigger where not tgisinternal and tgname = 'signataire_par_defaut'
        and tgrelid = 'public.ri_contrats'::regclass) = 1),
  ('info : contrats sans signataire (registres ouverts)',
     (select count(*) from public.ri_contrats c join public.registre_annees a on a.annee = c.annee and a.statut = 'ouvert'
       where not exists (select 1 from public.ri_signataires_reception s where s.annee = c.annee and s.reference_contrat = c.reference))::text,
     '0 (sinon : entité qui tient le registre absente du périmètre)',
     true),
  ('info : comptes hors domaine @actionlogement.fr',
     coalesce((select string_agg(email, ', ') from public.users where lower(email) !~ '@actionlogement\.fr$'), 'aucun'), 'aucun (sinon à supprimer)',
     true),
  ('info : comptes par rôle (incidents)',
     (select string_agg(coalesce(role::text, 'aucun') || ' : ' || n, ', ' order by role) from (select role, count(*) n from public.users group by role) r), '-',
     true),
  ('info : comptes par rôle sur le registre',
     (select string_agg(coalesce(role_registre::text, 'aucun accès') || ' : ' || n, ', ' order by role_registre)
      from (select role_registre, count(*) n from public.users group by role_registre) r), '-',
     true)
) as v(controle, resultat, attendu, ok);
