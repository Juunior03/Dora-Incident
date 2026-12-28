-- Signataires (réception, B_03.01) rattachés automatiquement aux contrats
--
-- Registre individuel : chaque contrat est signé par l'entité qui tient le registre. Lorsqu'un contrat
-- est créé (saisie ou import Excel), la ligne « contrat + entité qui tient le registre » est ajoutée
-- dans ri_signataires_reception, à condition que :
--   - le contrat n'ait toujours aucun signataire à la fin de l'opération (déclencheur différé : une
--     année copiée garde exactement les signataires de l'année d'origine) ;
--   - l'entité qui tient le registre figure parmi les entités du périmètre de la même année.
-- Rien n'est fait à la modification d'un contrat : un signataire supprimé ou changé n'est jamais recréé.
-- La suppression d'un contrat supprime déjà ses signataires (clé étrangère « on delete cascade »).
-- Les contrats existants sans signataire des registres ouverts sont rattachés une fois, ici.
-- Seul B_03.01 est concerné : B_03.03 (fourniture intra-groupe) ne vaut pas pour tous les contrats.
-- Les contrôles du registre (ri_anomalies) ne changent pas.
-- Migration idempotente : elle peut être rejouée sans erreur.
-- Retour arrière : supabase/rollback/20261017000000_signataires_par_defaut_rollback.sql

begin;

set local client_min_messages = warning;

create or replace function public.ri_signataire_par_defaut()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  insert into public.ri_signataires_reception (annee, reference_contrat, lei_entite)
  select c.annee, c.reference, t.lei
  from public.ri_contrats c
  join public.ri_teneur_registre t on t.annee = c.annee
  join public.ri_entites e on e.annee = t.annee and e.lei = t.lei
  where c.annee = new.annee and c.reference = new.reference
    and not exists (select 1 from public.ri_signataires_reception s
                    where s.annee = c.annee and s.reference_contrat = c.reference)
  on conflict do nothing;
  return null;
end;
$$;

comment on function public.ri_signataire_par_defaut() is
  'Ajoute l''entité qui tient le registre comme signataire (B_03.01) d''un contrat créé sans signataire';

drop trigger if exists signataire_par_defaut on public.ri_contrats;
create constraint trigger signataire_par_defaut
  after insert on public.ri_contrats
  deferrable initially deferred
  for each row execute function public.ri_signataire_par_defaut();

-- Rattachement des contrats existants sans signataire, dans les registres ouverts
insert into public.ri_signataires_reception (annee, reference_contrat, lei_entite)
select c.annee, c.reference, t.lei
from public.ri_contrats c
join public.registre_annees a on a.annee = c.annee and a.statut = 'ouvert'
join public.ri_teneur_registre t on t.annee = c.annee
join public.ri_entites e on e.annee = t.annee and e.lei = t.lei
where not exists (select 1 from public.ri_signataires_reception s
                  where s.annee = c.annee and s.reference_contrat = c.reference)
on conflict do nothing;

commit;
