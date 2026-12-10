-- Retour arrière de 20261010000000_roles_listes_deroulantes.sql
-- Les colonnes de rôle redeviennent du texte (saisie libre dans le Studio), avec un contrôle de
-- liste pour garder les mêmes valeurs autorisées. Les rôles des comptes sont conservés.

begin;

set local client_min_messages = warning;

do $$
declare
  defaut text;
begin
  if to_regtype('public.role_declarations') is not null
     and exists (select 1 from pg_attribute where attrelid = 'public.users'::regclass and attname = 'role'
                   and atttypid = 'public.role_declarations'::regtype) then
    select substring(pg_get_expr(ad.adbin, ad.adrelid) from '^''([a-z]+)''')
      into defaut
      from pg_attrdef ad join pg_attribute a on a.attrelid = ad.adrelid and a.attnum = ad.adnum
     where ad.adrelid = 'public.users'::regclass and a.attname = 'role';
    alter table public.users alter column role drop default;
    alter table public.users alter column role type text using role::text;
    if defaut is not null then
      execute format('alter table public.users alter column role set default %L', defaut);
    end if;
    alter table public.users add constraint users_role_check
      check (role in ('saisisseur', 'validateur', 'auditeur'));
  end if;

  if to_regtype('public.role_registre') is not null
     and exists (select 1 from pg_attribute where attrelid = 'public.users'::regclass and attname = 'role_registre'
                   and atttypid = 'public.role_registre'::regtype) then
    alter table public.users alter column role_registre type text using role_registre::text;
    alter table public.users add constraint users_role_registre_check
      check (role_registre in ('gestionnaire', 'lecteur'));
  end if;
end;
$$;

drop type if exists public.role_declarations;
drop type if exists public.role_registre;

-- Les fonctions current_user_role() et current_registre_role() (conversion en texte) restent
-- valables sur des colonnes texte : elles ne sont pas modifiées.

commit;
