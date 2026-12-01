-- =====================================================================================================
-- 52 · Fiches contrats : critères notés par demi-points (0 ; 0,5 ; 1 ; … ; 4,5 ; 5), en plus de « NE ».
--   Les moyennes (compétences, notes sur 20, résultats) acceptent déjà les décimales.
-- À exécuter une fois dans Supabase (SQL Editor → New query → Run). Relancer ne casse rien.
-- Aucune donnée d'élève dans ce script ; les notes déjà saisies ne changent pas.
-- =====================================================================================================

do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'public.notes'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%valeur%' loop
    execute format('alter table public.notes drop constraint %I', c);
  end loop;
end $$;
alter table public.notes add constraint notes_valeur_check
  check (valeur in ('0', '0.5', '1', '1.5', '2', '2.5', '3', '3.5', '4', '4.5', '5', 'NE'));
