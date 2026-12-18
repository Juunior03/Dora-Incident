-- Retour arrière de 20261011000000_lignes_en_attente_tableau_vide.sql
-- Vider un tableau ne touche plus à ses lignes en attente. Les lignes déjà effacées ne reviennent pas.

begin;

set local client_min_messages = warning;

do $$
declare
  t text;
begin
  foreach t in array array['ri_teneur_registre', 'ri_entites', 'ri_succursales', 'ri_prestataires',
                           'ri_fonctions', 'ri_contrats', 'ri_contrats_services', 'ri_sous_traitance',
                           'ri_evaluations', 'ri_accords_intragroupe', 'ri_signataires_reception',
                           'ri_signataires_fourniture', 'ri_definitions'] loop
    execute format('drop trigger if exists effacer_attente_si_vide on public.%I', t);
    execute format('drop trigger if exists effacer_attente_si_vide_truncate on public.%I', t);
  end loop;
end;
$$;

drop function if exists public.ri_effacer_attente_si_vide();

commit;
