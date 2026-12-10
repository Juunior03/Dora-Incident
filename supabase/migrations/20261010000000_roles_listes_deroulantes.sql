-- Rôles choisis dans une liste déroulante du Studio
--
-- Les colonnes public.users.role et public.users.role_registre passent du type texte à un type
-- énuméré : le Table Editor du Studio propose alors une liste déroulante au lieu d'une saisie
-- libre, et une valeur hors liste est refusée par la base.
--   - role          : saisisseur, validateur, auditeur (déclarations d'incident)
--   - role_registre : gestionnaire, lecteur, ou vide (aucun accès au registre)
-- Les droits ne changent pas : mêmes rôles, mêmes règles d'accès. Les valeurs existantes sont
-- reprises telles quelles (espaces et majuscules en trop corrigés). Le script s'arrête sans rien
-- modifier si une valeur ne correspond à aucun rôle, ou si une vue ou une règle d'accès lit
-- directement l'une de ces colonnes ; le message dit quoi corriger.
-- Le script est rejouable.
-- Retour arrière : supabase/rollback/20261010000000_roles_listes_deroulantes_rollback.sql

begin;

set local client_min_messages = warning;

-- Types énumérés (l'ordre est celui de la liste déroulante)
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
  'Rôle sur les déclarations d''incident : saisisseur (rédige), validateur (valide), auditeur (consulte)';
comment on type public.role_registre is
  'Rôle sur le registre d''information : gestionnaire (modifie), lecteur (consulte)';

-- Contrôles préalables : arrêt avant toute modification si la conversion ne peut pas se faire
do $$
declare
  hors_liste text;
  dependants text;
begin
  select string_agg(format('%s (%s)', coalesce(email, id::text), role), ', ')
    into hors_liste
    from public.users
   where role is not null
     and lower(trim(role::text)) not in ('saisisseur', 'validateur', 'auditeur');
  if hors_liste is not null then
    raise exception 'Rôle inconnu dans public.users.role : %. Corrigez ces comptes (saisisseur, validateur ou auditeur) puis relancez le script.', hors_liste;
  end if;

  select string_agg(format('%s (%s)', coalesce(email, id::text), role_registre), ', ')
    into hors_liste
    from public.users
   where role_registre is not null
     and lower(trim(role_registre::text)) not in ('gestionnaire', 'lecteur');
  if hors_liste is not null then
    raise exception 'Rôle inconnu dans public.users.role_registre : %. Corrigez ces comptes (gestionnaire, lecteur ou vide) puis relancez le script.', hors_liste;
  end if;

  -- Une vue ou une règle d'accès qui lit directement la colonne empêche d'en changer le type
  select string_agg(distinct objet, ', ')
    into dependants
    from (
      select format('vue %s', r.ev_class::regclass) as objet
        from pg_depend d
        join pg_rewrite r on r.oid = d.objid
        join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
       where d.classid = 'pg_rewrite'::regclass
         and d.refobjid = 'public.users'::regclass
         and a.attname in ('role', 'role_registre')
         and r.ev_class <> 'public.users'::regclass
      union all
      select format('règle « %s » sur %s', p.polname, p.polrelid::regclass)
        from pg_depend d
        join pg_policy p on p.oid = d.objid
        join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
       where d.classid = 'pg_policy'::regclass
         and d.refobjid = 'public.users'::regclass
         and a.attname in ('role', 'role_registre')
    ) o;
  if dependants is not null then
    raise exception 'Ces objets lisent directement public.users.role ou role_registre : %. Ils doivent passer par public.current_user_role() / public.current_registre_role(). Contactez l''équipe SSI avant de relancer.', dependants;
  end if;
end;
$$;

-- Conversion des colonnes
do $$
declare
  c record;
  defaut text;
  valeur text;
begin
  for c in select * from (values ('role', 'role_declarations'), ('role_registre', 'role_registre')) v(colonne, type_enum)
  loop
    -- Déjà converti (nouveau passage du script)
    if exists (select 1 from pg_attribute
                where attrelid = 'public.users'::regclass and attname = c.colonne
                  and atttypid = to_regtype('public.' || c.type_enum)) then
      continue;
    end if;

    -- Les contrôles de liste existants sont remplacés par le type énuméré
    for valeur in
      select con.conname
        from pg_constraint con
        join pg_attribute a on a.attrelid = con.conrelid and a.attnum = any (con.conkey)
       where con.conrelid = 'public.users'::regclass and con.contype = 'c' and a.attname = c.colonne
    loop
      execute format('alter table public.users drop constraint %I', valeur);
    end loop;

    -- Valeur par défaut éventuelle, conservée si c'est l'un des rôles
    select pg_get_expr(ad.adbin, ad.adrelid)
      into defaut
      from pg_attrdef ad
      join pg_attribute a on a.attrelid = ad.adrelid and a.attnum = ad.adnum
     where ad.adrelid = 'public.users'::regclass and a.attname = c.colonne;
    execute format('alter table public.users alter column %I drop default', c.colonne);

    execute format('alter table public.users alter column %1$I type public.%2$I using nullif(lower(trim(%1$I::text)), '''')::public.%2$I',
                   c.colonne, c.type_enum);

    valeur := substring(defaut from '^''([a-z]+)''');
    if valeur is not null and valeur = any (enum_range(null::public.role_declarations)::text[]
                                            || enum_range(null::public.role_registre)::text[]) then
      execute format('alter table public.users alter column %I set default %L::public.%I', c.colonne, valeur, c.type_enum);
    end if;
  end loop;
end;
$$;

-- Les fonctions utilisées par les règles d'accès renvoient toujours du texte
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

revoke all on function public.current_user_role() from public, anon;
grant execute on function public.current_user_role() to authenticated;
revoke all on function public.current_registre_role() from public, anon;
grant execute on function public.current_registre_role() to authenticated;

commit;
