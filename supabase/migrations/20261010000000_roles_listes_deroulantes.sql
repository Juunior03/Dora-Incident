-- =============================================================================
-- Rôles : colonnes users.role et users.role_registre en type énuméré
--
-- L'éditeur de tables du Studio propose alors une liste déroulante au lieu d'un champ libre :
--   - role          : saisisseur, validateur, auditeur (déclarations d'incident)
--   - role_registre : gestionnaire, lecteur, ou vide (aucun accès au registre)
-- Les valeurs et les droits ne changent pas.
--
-- Les règles d'accès qui lisent directement ces colonnes (créées dans le Studio, par exemple
-- auditeurs_can_read_validated_reports) empêchent d'en changer le type : elles sont mises de côté,
-- puis recréées à l'identique, la colonne y étant lue en texte comme avant.
--
-- Migration idempotente : elle peut être rejouée sans erreur.
-- Retour arrière : supabase/rollback/20261010000000_roles_listes_deroulantes_rollback.sql
-- =============================================================================

begin;

set local client_min_messages = warning;

do $$
begin
  if to_regtype('public.role_declarations') is null then
    create type public.role_declarations as enum ('saisisseur', 'validateur', 'auditeur');
  end if;
  if to_regtype('public.role_registre') is null then
    create type public.role_registre as enum ('gestionnaire', 'lecteur');
  end if;
end;
$$;

comment on type public.role_declarations is
  'saisisseur : rédige et soumet · validateur : relit et valide · auditeur : consulte';
comment on type public.role_registre is
  'gestionnaire : consulte et modifie le registre · lecteur : consulte le registre';

do $$
declare
  hors_liste text;
  r record;
  nom text;
begin
  -- Déjà converties (nouveau passage du script) : rien à faire
  if (select count(*) from pg_attribute
       where attrelid = 'public.users'::regclass
         and ((attname = 'role' and atttypid = 'public.role_declarations'::regtype)
           or (attname = 'role_registre' and atttypid = 'public.role_registre'::regtype))) = 2 then
    return;
  end if;

  -- Une valeur hors liste arrête le script avant toute modification
  select string_agg(format('%s (« %s »)', coalesce(email, id::text), role), ', ') into hors_liste
    from public.users where role is not null and role::text not in ('saisisseur', 'validateur', 'auditeur');
  if hors_liste is not null then
    raise exception 'Rôle inconnu dans users.role : %. Corrigez ces comptes puis relancez le script.', hors_liste;
  end if;
  select string_agg(format('%s (« %s »)', coalesce(email, id::text), role_registre), ', ') into hors_liste
    from public.users where role_registre is not null and role_registre::text not in ('gestionnaire', 'lecteur');
  if hors_liste is not null then
    raise exception 'Rôle inconnu dans users.role_registre : %. Corrigez ces comptes puis relancez le script.', hors_liste;
  end if;

  -- Règles d'accès qui lisent ces colonnes : mises de côté avec leur définition exacte
  create temporary table regles_a_recreer on commit drop as
    select distinct p.polname, p.polrelid::regclass as tbl,
           case p.polcmd when 'r' then 'select' when 'a' then 'insert' when 'w' then 'update'
                         when 'd' then 'delete' else 'all' end as cmd,
           case when p.polpermissive then 'permissive' else 'restrictive' end as mode,
           case when p.polroles = '{0}' then 'public'
                else (select string_agg(quote_ident(rolname), ', ') from pg_roles where oid = any (p.polroles)) end as roles,
           pg_get_expr(p.polqual, p.polrelid) as qual,
           pg_get_expr(p.polwithcheck, p.polrelid) as with_check
      from pg_depend d
      join pg_policy p on p.oid = d.objid
      join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
     where d.classid = 'pg_policy'::regclass
       and d.refobjid = 'public.users'::regclass
       and a.attname in ('role', 'role_registre');

  for r in select * from regles_a_recreer loop
    execute format('drop policy %I on %s', r.polname, r.tbl);
  end loop;

  -- Les contrôles de valeurs existants sont remplacés par le type lui-même
  for nom in
    select con.conname from pg_constraint con
      join pg_attribute a on a.attrelid = con.conrelid and a.attnum = any (con.conkey)
     where con.conrelid = 'public.users'::regclass and con.contype = 'c' and a.attname in ('role', 'role_registre')
  loop
    execute format('alter table public.users drop constraint %I', nom);
  end loop;

  -- Conversion ; la valeur par défaut éventuelle est reprise
  select substring(pg_get_expr(ad.adbin, ad.adrelid) from '^''([a-z]+)''') into nom
    from pg_attrdef ad join pg_attribute a on a.attrelid = ad.adrelid and a.attnum = ad.adnum
   where ad.adrelid = 'public.users'::regclass and a.attname = 'role';
  alter table public.users alter column role drop default;
  alter table public.users alter column role type public.role_declarations using role::text::public.role_declarations;
  if nom in ('saisisseur', 'validateur', 'auditeur') then
    execute format('alter table public.users alter column role set default %L::public.role_declarations', nom);
  end if;
  alter table public.users alter column role_registre type public.role_registre using role_registre::text::public.role_registre;

  -- Recréation des règles mises de côté : même texte, colonne lue en texte comme avant
  for r in select * from regles_a_recreer loop
    execute format('create policy %I on %s as %s for %s to %s%s%s', r.polname, r.tbl, r.mode, r.cmd, r.roles,
      case when r.qual is not null then format(' using (%s)',
        regexp_replace(r.qual, '\m(([[:alnum:]_]+\.)?(role_registre|role))\M(?!\s*\()', '(\1)::text', 'g')) else '' end,
      case when r.with_check is not null then format(' with check (%s)',
        regexp_replace(r.with_check, '\m(([[:alnum:]_]+\.)?(role_registre|role))\M(?!\s*\()', '(\1)::text', 'g')) else '' end);
  end loop;
end;
$$;

comment on column public.users.role is
  'Rôle sur les déclarations d''incident : saisisseur, validateur, auditeur';
comment on column public.users.role_registre is
  'Rôle sur le registre d''information : gestionnaire (modifie), lecteur (consulte), vide (aucun accès)';

-- Fonctions : mêmes résultats (texte), le type énuméré est converti
create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select role::text from public.users where id = auth.uid()
$$;

create or replace function public.current_registre_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select role_registre::text from public.users where id = auth.uid()
$$;

revoke all on function public.current_user_role(), public.current_registre_role() from public, anon;
grant execute on function public.current_user_role(), public.current_registre_role() to authenticated;

commit;
