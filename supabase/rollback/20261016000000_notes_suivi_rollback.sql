-- Retour arrière de 20261016000000_notes_suivi.sql
-- Retire le suivi « traitée » des notes personnelles ; le texte des notes est conservé.

begin;

set local client_min_messages = warning;

alter table public.registre_notes drop column if exists traitee;
alter table public.registre_notes drop column if exists traitee_le;

commit;
