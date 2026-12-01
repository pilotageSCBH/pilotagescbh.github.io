-- =====================================================================================================
-- 58 · Fiches contrats : note finale sur 20 arrondie au demi-point supérieur (13,2 → 13,5 ; 13,6 → 14 ; 13,5 → 13,5).
--   Concerne les notes reprises dans « Résultats et moyennes » et la fiche élève (contrats sommatifs).
--   Le site applique le même arrondi sur les fiches contrats, leurs PDF et l'espace élève.
-- À exécuter une fois dans Supabase (SQL Editor → New query → Run). Relancer ne casse rien.
-- Aucune donnée d'élève dans ce script.
-- =====================================================================================================

create or replace function public.notes_sommatives(p bigint) returns table (contrat_id bigint, eleve_id bigint, note numeric)
language sql stable set search_path = public as $$
  with g as (
    select k.contrat_id, k.groupe, n.eleve_id, sum(n.valeur::numeric * k.coefficient) / nullif(sum(k.coefficient), 0) as m
    from contrats c
    left join sequences s on s.id = c.sequence_id
    join criteres k on k.contrat_id = c.id and k.actif
    join notes n on n.critere_id = k.id and n.valeur <> 'NE'
    where c.type = 'sommatif' and coalesce(s.promotion_id, c.promotion_id) = p
    group by 1, 2, 3)
  select contrat_id, eleve_id, ceil(avg(m) * 8 - 0.000000001) / 2 from g where m is not null group by 1, 2;
$$;
