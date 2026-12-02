-- =====================================================================================================
-- 62 · Sous-critères : la note calculée du critère (moyenne de ses sous-critères) garde une décimale, sans arrondi
--   au demi-point (ex. 3,3). La saisie à la main reste de 0 à 5 par demi-points.
-- À exécuter une fois dans Supabase (SQL Editor → New query → Run), après le script 60. Relancer ne casse rien.
-- Aucune donnée d'élève dans ce script ; les notes déjà calculées sont recalculées.
-- =====================================================================================================

-- notes : toute valeur de 0 à 5 avec au plus une décimale, ou NE
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'public.notes'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%valeur%' loop
    execute format('alter table public.notes drop constraint %I', c);
  end loop;
end $$;
alter table public.notes add constraint notes_valeur_check
  check (valeur = 'NE' or (valeur ~ '^[0-5](\.[0-9])?$' and valeur::numeric <= 5));

create or replace function public.recalculer_critere(k bigint, e bigint) returns void
language plpgsql security definer set search_path = public as $$
declare moy numeric; nb int; v text;
begin
  if k is null or e is null then return; end if;
  if not exists (select 1 from sous_criteres where critere_id = k) then return; end if;
  select avg(n.valeur::numeric), count(*) into moy, nb from notes_sous n join sous_criteres s on s.id = n.sous_critere_id
   where s.critere_id = k and n.eleve_id = e and n.valeur <> 'NE';
  if nb = 0 then
    if exists (select 1 from notes_sous n join sous_criteres s on s.id = n.sous_critere_id where s.critere_id = k and n.eleve_id = e) then
      insert into notes (critere_id, eleve_id, valeur) values (k, e, 'NE') on conflict (critere_id, eleve_id) do update set valeur = 'NE';
    else delete from notes where critere_id = k and eleve_id = e; end if;
  else
    v := trim(trailing '.' from trim(trailing '0' from to_char(round(moy, 1), 'FM0.0')));   -- une décimale : « 3.3 », « 4 »
    insert into notes (critere_id, eleve_id, valeur) values (k, e, v) on conflict (critere_id, eleve_id) do update set valeur = excluded.valeur;
  end if;
end $$;
revoke all on function public.recalculer_critere(bigint, bigint) from public, anon, authenticated;

-- notes des critères qui ont des sous-critères : recalculées avec une décimale
do $$ declare r record; begin
  for r in select distinct s.critere_id, n.eleve_id from sous_criteres s join notes_sous n on n.sous_critere_id = s.id loop
    perform public.recalculer_critere(r.critere_id, r.eleve_id);
  end loop;
end $$;
