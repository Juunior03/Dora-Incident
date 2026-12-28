-- Suivi des notes personnelles : « à traiter » ou « traitée »
--
-- Une note sert souvent de rappel : son auteur la marque traitée une fois l'action faite. Les notes
-- traitées restent consultables. Mêmes règles d'accès que les notes (chacun ne voit que les siennes).
-- Migration idempotente : elle peut être rejouée sans erreur.
-- Retour arrière : supabase/rollback/20261016000000_notes_suivi_rollback.sql

begin;

set local client_min_messages = warning;

alter table public.registre_notes add column if not exists traitee boolean not null default false;
alter table public.registre_notes add column if not exists traitee_le timestamptz;

comment on column public.registre_notes.traitee is 'Note marquée traitée par son auteur (rappel effectué)';

commit;
