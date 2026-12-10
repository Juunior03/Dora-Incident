-- Retour arrière de 20261010000000_roles_listes_deroulantes.sql
-- Les colonnes de rôle redeviennent du texte (saisie libre dans le Studio), avec un contrôle des
-- valeurs autorisées. Les rôles des comptes sont conservés. Les règles d'accès qui lisent ces
-- colonnes sont mises de côté puis recréées à l'identique (elles restent valables sur du texte).

begin;

set local client_min_messages = warning;

do $$
declare
  r record;
  defaut text;
begin
  if to_regtype('public.role_declarations') is null then
    return;
  end if;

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

  select substring(pg_get_expr(ad.adbin, ad.adrelid) from '^''([a-z]+)''') into defaut
    from pg_attrdef ad join pg_attribute a on a.attrelid = ad.adrelid and a.attnum = ad.adnum
   where ad.adrelid = 'public.users'::regclass and a.attname = 'role';
  alter table public.users alter column role drop default;
  alter table public.users alter column role type text using role::text;
  alter table public.users alter column role_registre type text using role_registre::text;
  if defaut is not null then
    execute format('alter table public.users alter column role set default %L', defaut);
  end if;
  alter table public.users add constraint users_role_check check (role in ('saisisseur', 'validateur', 'auditeur'));
  alter table public.users add constraint users_role_registre_check check (role_registre in ('gestionnaire', 'lecteur'));

  for r in select * from regles_a_recreer loop
    execute format('create policy %I on %s as %s for %s to %s%s%s', r.polname, r.tbl, r.mode, r.cmd, r.roles,
      case when r.qual is not null then format(' using (%s)', r.qual) else '' end,
      case when r.with_check is not null then format(' with check (%s)', r.with_check) else '' end);
  end loop;
end;
$$;

drop type if exists public.role_declarations;
drop type if exists public.role_registre;

commit;
