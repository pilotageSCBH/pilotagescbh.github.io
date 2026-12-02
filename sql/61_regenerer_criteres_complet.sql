-- =====================================================================================================
-- 61 · Fiches contrats : « ↻ Régénérer les critères du référentiel » remet TOUS les critères comme dans le
--   référentiel (remplace la version du script 60) :
--   - rubriques attendues : compétences de la séquence (contrat sommatif), objectifs opérationnels de la séance
--     (contrat formatif), compétences déjà présentes (contrat hors séquence) ;
--   - dans chaque rubrique : exactement les indicateurs de performance / résultats attendus du référentiel, dans
--     leur ordre, avec leur texte d'origine ; les critères retirés sont remis, ceux qui manquent recréés ;
--   - les critères en trop dans ces rubriques (ajoutés à la main) sont supprimés avec leurs notes ;
--   - les rubriques du référentiel qui ne sont plus attendues sont retirées (récupérables) ;
--   - les rubriques libres (contrats hors séquence) ne changent pas ; les notes et sous-critères des critères
--     conservés restent.
-- Une seule action : « ↶ Annuler » remet la fiche comme avant.
-- Annule aussi l'arrondi au demi-point du script 58 : la note finale sur 20 garde sa valeur (affichée avec une décimale).
-- À exécuter une fois dans Supabase (SQL Editor → New query → Run), après le script 60. Relancer ne casse rien.
-- Aucune donnée d'élève dans ce script.
-- =====================================================================================================

create or replace function public.regenerer_criteres(c bigint) returns integer
language plpgsql set search_path = public as $$
declare ct record; att record; ex record; n integer := 0; r integer; groupes_att text[] := '{}';
begin
  if not public.peut_contrat(c) then raise exception 'Vous ne pouvez pas modifier cette fiche contrat.'; end if;
  select * into ct from contrats where id = c;

  -- 1. critères attendus : (rubrique, ordre de rubrique, ordre, texte)
  create temp table if not exists _attendus (groupe text, groupe_ordre int, ordre int, texte text) on commit drop;
  delete from _attendus;
  if ct.type = 'formatif' and ct.seance_id is not null then
    insert into _attendus
    select l.txt, l.n, i.n, i.r
    from (select o.n, trim(regexp_replace(o.ligne, '^\s*[-•]\s*', '')) as txt
          from seances, unnest(string_to_array(replace(objectifs_ops, chr(13), ''), chr(10))) with ordinality as o(ligne, n)
          where id = ct.seance_id and trim(regexp_replace(o.ligne, '^\s*[-•]\s*', '')) <> '') l
    join taches t on t.code = substring(l.txt from '\[(A\d+-T\d+)\]')
    cross join lateral unnest(t.resultats) with ordinality as i(r, n);
  else
    insert into _attendus
    select cp.code, cp.ordre, i.n, i.t
    from competences cp cross join lateral unnest(cp.indicateurs) with ordinality as i(t, n)
    where case when ct.type = 'sommatif' and ct.sequence_id is not null
               then cp.code in (select unnest(x.competences) from seances x where x.sequence_id = ct.sequence_id)
               else cp.code in (select distinct groupe from criteres where contrat_id = c) end;
  end if;
  select coalesce(array_agg(distinct groupe), '{}') into groupes_att from _attendus;

  -- 2. dans chaque rubrique attendue : chaque critère du référentiel, au bon ordre et avec son texte d'origine
  for att in select * from _attendus order by groupe_ordre, ordre loop
    select * into ex from criteres where contrat_id = c and groupe = att.groupe and texte = att.texte order by actif desc, id limit 1;
    if not found then   -- texte changé : on reprend le critère du référentiel qui occupait cette place
      select * into ex from criteres k where k.contrat_id = c and k.groupe = att.groupe and not k.libre and k.ordre = att.ordre
        and k.texte not in (select a2.texte from _attendus a2 where a2.groupe = att.groupe) order by k.id limit 1;
    end if;
    if found then
      update criteres set texte = att.texte, ordre = att.ordre, groupe_ordre = att.groupe_ordre, actif = true, libre = false
      where id = ex.id and (texte, ordre, groupe_ordre, actif, libre) is distinct from (att.texte, att.ordre, att.groupe_ordre, true, false);
      get diagnostics r = row_count; n := n + r;
    else
      insert into criteres (contrat_id, groupe, groupe_ordre, ordre, texte) values (c, att.groupe, att.groupe_ordre, att.ordre, att.texte);
      n := n + 1;
    end if;
  end loop;

  -- 3. critères en trop dans les rubriques attendues : supprimés (avec leurs notes) ; doublons d'un même texte aussi
  delete from criteres k where k.contrat_id = c and k.groupe = any (groupes_att)
    and (not exists (select 1 from _attendus a where a.groupe = k.groupe and a.texte = k.texte)
         or exists (select 1 from criteres k2 where k2.contrat_id = c and k2.groupe = k.groupe and k2.texte = k.texte and k2.id < k.id));
  get diagnostics r = row_count; n := n + r;

  -- 4. rubriques du référentiel plus attendues (contrats de séquence ou de séance) : retirées, récupérables
  if ct.sequence_id is not null or ct.seance_id is not null then
    update criteres set actif = false
    where contrat_id = c and actif and not libre and not (groupe = any (groupes_att));
    get diagnostics r = row_count; n := n + r;
    -- objectif sans tâche du référentiel : deux critères à rédiger s'il n'en a aucun
    if ct.type = 'formatif' then
      insert into criteres (contrat_id, groupe, groupe_ordre, ordre, texte, libre)
      select c, l.txt, l.n, v.o, '', true
      from (select o.n, trim(regexp_replace(o.ligne, '^\s*[-•]\s*', '')) as txt
            from seances, unnest(string_to_array(replace(objectifs_ops, chr(13), ''), chr(10))) with ordinality as o(ligne, n)
            where id = ct.seance_id and trim(regexp_replace(o.ligne, '^\s*[-•]\s*', '')) <> '') l
      cross join (values (1), (2)) v(o)
      where not (l.txt = any (groupes_att)) and not exists (select 1 from criteres x where x.contrat_id = c and x.groupe = l.txt and x.actif);
      get diagnostics r = row_count; n := n + r;
    end if;
  end if;
  return n;
end $$;
revoke all on function public.regenerer_criteres(bigint) from public, anon;
grant execute on function public.regenerer_criteres(bigint) to authenticated;

-- notes / 20 des contrats sommatifs (scripts 20 et 58) : sans arrondi au demi-point, une décimale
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
  select contrat_id, eleve_id, round(avg(m) * 4, 1) from g where m is not null group by 1, 2;
$$;
