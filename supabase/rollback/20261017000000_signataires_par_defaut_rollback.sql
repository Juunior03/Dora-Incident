-- Retour arrière de 20261017000000_signataires_par_defaut.sql
-- Arrête le rattachement automatique. Les signataires déjà créés sont conservés : ce sont des lignes
-- du registre comme les autres (à supprimer à la main si besoin).

begin;

set local client_min_messages = warning;

drop trigger if exists signataire_par_defaut on public.ri_contrats;
drop function if exists public.ri_signataire_par_defaut();

commit;
