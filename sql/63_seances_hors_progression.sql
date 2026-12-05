-- =====================================================================================================
-- 63 · Séances hors séquence placées dans la progression : visibles dans l'espace élève (Ma semaine,
--      travail à la maison), comme les séances des séquences.
--      + durée de séance 55 min proposée dans le séquençage et les fiches hors séquence.
-- À exécuter une fois dans Supabase (SQL Editor → New query → Run). Relancer le script ne casse rien.
-- =====================================================================================================

-- durée 55 min (55/60 h)
insert into public.durees (heures) values (0.916667) on conflict do nothing;

-- détails (objectifs, travail à la maison) : séances des séquences de la promotion + séances hors séquence
create or replace function public.details_seances_eleve(p bigint) returns json
language sql stable security definer set search_path = public as $$
  with futures as (select seance_id from public.seances_futures_eleve(p))
  select coalesce(json_agg(json_build_object(
      'id', x.id,
      'objectifs_ops', x.objectifs_ops,
      'maison_avant', case when x.id in (select seance_id from futures) then null else f.maison_avant end,
      'maison_apres', case when x.id in (select seance_id from futures) then null else f.maison_apres end)), '[]')
  from seances x
  left join fiches_seance f on f.seance_id = x.id
  where x.sequence_id in (select id from sequences where promotion_id = p)
     or (x.sequence_id is null and x.promotion_id = p);
$$;

-- données de l'espace élève : la liste des séances inclut celles hors séquence (avec leur matière)
do $$
declare d text; n text;
begin
  select pg_get_functiondef(o.oid) into d from pg_proc o where o.oid = 'public.donnees_eleve(bigint, bigint, bigint, boolean)'::regprocedure;
  n := replace(d, 'seas as (select x.* from seances x join seqs s on s.id = x.sequence_id)',
                  'seas as (select x.* from seances x where x.sequence_id in (select id from seqs) or (x.sequence_id is null and x.promotion_id = p))');
  n := replace(n, '''seances'', (select coalesce(json_agg(json_build_object(''id'', x.id, ''sequence_id'', x.sequence_id, ''numero'',',
                  '''seances'', (select coalesce(json_agg(json_build_object(''id'', x.id, ''sequence_id'', x.sequence_id, ''matiere_id'', x.matiere_id, ''numero'',');
  if n <> d then execute n; end if;
end $$;
