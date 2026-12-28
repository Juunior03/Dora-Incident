-- Retour arrière de 20261014000000_annuaire_prestataires.sql
-- Supprime l'annuaire des prestataires et ses informations internes (irréversible : exporter avant si
-- besoin). Les registres ne sont pas modifiés.

begin;

set local client_min_messages = warning;

drop trigger if exists vers_annuaire on public.ri_prestataires;
drop function if exists public.ri_prestataire_vers_annuaire();
drop function if exists public.ri_presence_prestataires();
drop table if exists public.prestataires_annuaire;
drop function if exists public.journaliser_annuaire();

commit;
