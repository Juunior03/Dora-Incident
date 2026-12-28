-- Retour arrière de 20261015000000_notes_personnelles.sql
-- Supprime les notes personnelles de tous les comptes (irréversible). Le registre n'est pas modifié.

begin;

set local client_min_messages = warning;

drop table if exists public.registre_notes;
drop function if exists public.registre_notes_horodatage();

commit;
