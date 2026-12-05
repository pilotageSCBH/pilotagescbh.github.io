-- =====================================================================================================
-- 66 · Jour du cours de chaque matière (lundi … samedi). Sert à dater automatiquement le travail préparatoire
--      d'une séance : à faire pour le jour du cours de la semaine où la séance est placée dans la progression
--      (date modifiable à la main dans la fiche de déroulement).
-- À exécuter une fois dans Supabase (SQL Editor → New query → Run). Relancer le script ne casse rien.
-- Aucune donnée d'élève dans ce script.
-- =====================================================================================================
alter table public.matieres add column if not exists jour_cours smallint check (jour_cours is null or jour_cours between 1 and 6);

create or replace function public.regler_jour_cours(m bigint, j integer) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.peut_matiere(m) then raise exception 'Seuls les enseignants de cette matière peuvent régler son jour de cours.'; end if;
  if j is not null and (j < 1 or j > 6) then raise exception 'Jour du cours : du lundi au samedi.'; end if;
  update matieres set jour_cours = j where id = m;
end $$;
revoke all on function public.regler_jour_cours(bigint, integer) from public, anon;
grant execute on function public.regler_jour_cours(bigint, integer) to authenticated;
