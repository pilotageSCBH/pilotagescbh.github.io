-- =====================================================================================================
-- 55 · Progression : durée de créneau par défaut de chaque matière (1 h à 8 h). Chaque semaine peut la changer
--   (progression_cases.duree_creneau, script 54). Réglable par les enseignants de la matière et l'administrateur.
-- À exécuter une fois dans Supabase (SQL Editor → New query → Run), après le script 54. Relancer ne casse rien.
-- Aucune donnée d'élève dans ce script.
-- =====================================================================================================

alter table public.matieres add column if not exists duree_creneau smallint check (duree_creneau is null or duree_creneau between 1 and 8);

create or replace function public.regler_creneau(m bigint, h integer) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.peut_matiere(m) then raise exception 'Seuls les enseignants de cette matière peuvent régler sa durée de créneau.'; end if;
  if h is not null and (h < 1 or h > 8) then raise exception 'Durée de créneau : de 1 h à 8 h.'; end if;
  update matieres set duree_creneau = h where id = m;
end $$;
revoke all on function public.regler_creneau(bigint, integer) from public, anon;
grant execute on function public.regler_creneau(bigint, integer) to authenticated;
