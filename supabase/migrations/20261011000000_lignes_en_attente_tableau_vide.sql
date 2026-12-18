-- Lignes importées en attente effacées quand leur tableau est vidé
--
-- Une ligne d'import non reprise (public.ri_import_rejets) attend d'entrer dans un tableau du
-- registre. Quand un utilisateur vide ce tableau (suppression de sa dernière ligne, depuis
-- l'application ou le Studio), on repart de zéro : ses lignes en attente sont effacées aussi,
-- au lieu de rester signalées comme anomalies bloquantes.
-- Un import n'efface jamais de lignes : un tableau resté vide après un import garde ses lignes en
-- attente. L'effacement est tracé dans le journal d'activité (suppression dans « Lignes en attente »).
-- Les lignes en attente déjà présentes ne sont pas modifiées par cette migration.
-- Migration idempotente : elle peut être rejouée sans erreur.
-- Retour arrière : supabase/rollback/20261011000000_lignes_en_attente_tableau_vide_rollback.sql

begin;

set local client_min_messages = warning;

-- Argument : clé du tableau dans l'application (colonne section de ri_import_rejets)
create or replace function public.ri_effacer_attente_si_vide()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  vide boolean;
begin
  execute format('select not exists (select 1 from %I.%I)', tg_table_schema, tg_table_name) into vide;
  if vide then
    delete from public.ri_import_rejets where section = tg_argv[0];
  end if;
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
                   'for each statement execute function public.ri_effacer_attente_si_vide(%L)', t.tbl, t.section);
    execute format('drop trigger if exists effacer_attente_si_vide_truncate on public.%I', t.tbl);
    execute format('create trigger effacer_attente_si_vide_truncate after truncate on public.%I '
                   'for each statement execute function public.ri_effacer_attente_si_vide(%L)', t.tbl, t.section);
  end loop;
end;
$$;

commit;
