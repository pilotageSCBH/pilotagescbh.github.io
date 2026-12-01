-- =====================================================================================================
-- 53 · Progression : jusqu'à 4 séances différentes la même semaine (même créneau) pour une matière.
--   Une séance peut aussi s'étendre sur plusieurs semaines (elle est placée dans chacune) tout en partageant
--   ces semaines avec d'autres séances.
--   Concerne aussi : espace élève (Ma semaine, calendrier), publication automatique des cours, copie d'une promotion.
-- À exécuter une fois dans Supabase (SQL Editor → New query → Run), après le script 46. Relancer ne casse rien.
-- Aucune donnée d'élève dans ce script.
-- =====================================================================================================

alter table public.progression_cases add column if not exists seance3_id bigint references public.seances (id) on delete set null;
alter table public.progression_cases add column if not exists seance4_id bigint references public.seances (id) on delete set null;
comment on column public.progression_cases.seance3_id is 'Troisième séance placée la même semaine (facultatif)';
comment on column public.progression_cases.seance4_id is 'Quatrième séance placée la même semaine (facultatif)';

-- séance de la promotion cible qui correspond (même matière, même n° de séquence et de séance)
create or replace function public.seance_equivalente(x bigint, cible bigint) returns bigint
language sql stable security definer set search_path = public as $$
  select x2.id from seances x join sequences sq on sq.id = x.sequence_id
  join sequences s2 on s2.promotion_id = cible and s2.matiere_id = sq.matiere_id and s2.numero = sq.numero
  join seances x2 on x2.sequence_id = s2.id and x2.numero = x.numero
  where x.id = seance_equivalente.x limit 1;
$$;
revoke all on function public.seance_equivalente(bigint, bigint) from public, anon;

-- cours figés quand une séance quitte une semaine passée (script 30), pour les 4 séances
create or replace function public.figer_case() returns trigger
language plpgsql security definer set search_path = public as $$
declare bouge boolean;
begin
  if tg_op = 'DELETE' then
    perform public.figer_cours(old.promotion_id, old.semaine, (select cours_lies from seances where id = old.seance_id));
    perform public.figer_cours(old.promotion_id, old.semaine, (select cours_lies from seances where id = old.seance2_id));
    perform public.figer_cours(old.promotion_id, old.semaine, (select cours_lies from seances where id = old.seance3_id));
    perform public.figer_cours(old.promotion_id, old.semaine, (select cours_lies from seances where id = old.seance4_id));
    return old;
  end if;
  bouge := old.semaine <> new.semaine or old.promotion_id <> new.promotion_id;
  if bouge or old.seance_id is distinct from new.seance_id then perform public.figer_cours(old.promotion_id, old.semaine, (select cours_lies from seances where id = old.seance_id)); end if;
  if bouge or old.seance2_id is distinct from new.seance2_id then perform public.figer_cours(old.promotion_id, old.semaine, (select cours_lies from seances where id = old.seance2_id)); end if;
  if bouge or old.seance3_id is distinct from new.seance3_id then perform public.figer_cours(old.promotion_id, old.semaine, (select cours_lies from seances where id = old.seance3_id)); end if;
  if bouge or old.seance4_id is distinct from new.seance4_id then perform public.figer_cours(old.promotion_id, old.semaine, (select cours_lies from seances where id = old.seance4_id)); end if;
  return new;
end $$;
create or replace function public.figer_seance() returns trigger
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  if tg_op = 'UPDATE' and new.cours_lies is not distinct from old.cours_lies then return new; end if;
  for c in select promotion_id, semaine from progression_cases where old.id in (seance_id, seance2_id, seance3_id, seance4_id) loop
    perform public.figer_cours(c.promotion_id, c.semaine, old.cours_lies);
  end loop;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

-- espace élève : séances suivantes cachées dans « Ma semaine » (script 46), pour les 4 séances
create or replace function public.seances_futures_eleve(p bigint) returns table (seance_id bigint)
language sql stable security definer set search_path = public as $$
  with wc as (select public.semaine_promo(annee_debut) w from promotions where id = p),
  pl as (
    select c.matiere_id, c.semaine, u.id from progression_cases c
    cross join lateral unnest(array[c.seance_id, c.seance2_id, c.seance3_id, c.seance4_id]) as u(id)
    where c.promotion_id = p and u.id is not null),
  prochaine as (select matiere_id, min(semaine) w from pl, wc where pl.semaine > wc.w group by matiere_id),
  ok as (select pl.id from pl cross join wc left join prochaine n on n.matiere_id = pl.matiere_id
         where pl.semaine <= wc.w or pl.semaine = n.w)
  select distinct pl.id from pl where pl.id not in (select id from ok);
$$;
revoke all on function public.seances_futures_eleve(bigint) from public, anon, authenticated;

-- données de l'espace élève (script 30) : les 4 séances de chaque case
create or replace function public.donnees_eleve(e bigint, c bigint, p bigint, apercu boolean) returns json
language plpgsql stable security definer set search_path = public as $$
declare r json; ap json := '[]';
begin
  -- appréciations : seulement si la table existe (script 15)
  if e is not null and to_regclass('public.appreciations') is not null then
    execute 'select coalesce(json_agg(json_build_object(''matiere_id'', a.matiere_id, ''texte'', a.texte)), ''[]'') from public.appreciations a where a.eleve_id = $1' into ap using e;
  end if;
  with seqs as (select * from sequences where promotion_id = p),
  seas as (select x.* from seances x join seqs s on s.id = x.sequence_id),
  ctr as (select * from contrats where promotion_id = p or sequence_id in (select id from seqs) or seance_id in (select id from seas)),
  crit as (select k.id, k.contrat_id, k.groupe, k.groupe_ordre, k.ordre, k.texte, k.coefficient from criteres k where k.actif and k.contrat_id in (select id from ctr)),
  livres as (select l.* from biblio_livres l where l.id in (select livre_id from public.livres_publies(p))),
  themes as (
    with recursive t0 as (select t.* from biblio_themes t where t.id in (select theme_id from livres)
      union select t.* from biblio_themes t join t0 on t.id = t0.parent_id)
    select distinct id, parent_id, nom, ordre, proprietaire from t0)
  select json_build_object(
    'eleve', case when apercu then json_build_object('id', 0, 'nom', 'FICTIF', 'prenom', 'Élève', 'statut', 'Scolaire', 'promotion_id', p, 'redoublant', false)
      else (select json_build_object('id', x.id, 'nom', x.nom, 'prenom', x.prenom, 'statut', x.statut, 'promotion_id', x.promotion_id, 'redoublant', x.redoublant) from eleves x where x.id = e) end,
    'compte', case when apercu then json_build_object('identifiant', 'eleve.fictif', 'fin_acces', (select make_date(annee_debut + 2, 7, 31) from promotions where id = p))
      else (select json_build_object('identifiant', k.identifiant, 'fin_acces', public.eleve_fin_acces(k.eleve_id)) from comptes_eleves k where k.eleve_id = c) end,
    'promotions', (select json_agg(row_to_json(x)) from promotions x where x.id = p),
    'matieres', (select coalesce(json_agg(row_to_json(m) order by m.ordre), '[]') from matieres m),
    'enseignants', (select coalesce(json_agg(json_build_object('id', x.id, 'nom', x.nom, 'matieres', x.matieres, 'profil_id', x.profil_id) order by x.ordre), '[]') from enseignants x),
    'competences', (select coalesce(json_agg(json_build_object('code', x.code, 'libelle', x.libelle, 'libelle_court', x.libelle_court, 'ordre', x.ordre) order by x.ordre), '[]') from competences x),
    'savoirs', (select coalesce(json_agg(json_build_object('code', x.code, 'libelle', x.libelle, 'libelle_court', x.libelle_court, 'ordre', x.ordre) order by x.ordre), '[]') from savoirs x),
    'sequences', (select coalesce(json_agg(json_build_object('id', s.id, 'matiere_id', s.matiere_id, 'numero', s.numero, 'intitule', s.intitule, 'objectif', s.objectif, 'promotion_id', s.promotion_id) order by s.matiere_id, s.numero), '[]') from seqs s),
    'seances', (select coalesce(json_agg(json_build_object('id', x.id, 'sequence_id', x.sequence_id, 'numero', x.numero, 'titre', x.titre, 'duree', x.duree, 'objectif_inter', x.objectif_inter,
        'savoirs', x.savoirs, 'competences', x.competences, 'cours_lies', (select coalesce(json_agg(json_build_object('id', (cl ->> 'id')::bigint, 'titre', cl ->> 'titre')), '[]')
          from jsonb_array_elements(coalesce(x.cours_lies, '[]')) cl where (cl ->> 'id') ~ '^\d+$' and (cl ->> 'id')::bigint in (select id from livres)))
        order by x.sequence_id, x.numero), '[]') from seas x),
    'progression_semaines', (select coalesce(json_agg(row_to_json(x)), '[]') from progression_semaines x where x.promotion_id = p),
    'progression_jours', (select coalesce(json_agg(row_to_json(x)), '[]') from progression_jours x where x.promotion_id = p),
    'progression_cases', (select coalesce(json_agg(json_build_object('promotion_id', x.promotion_id, 'matiere_id', x.matiere_id, 'semaine', x.semaine, 'seance_id', x.seance_id, 'seance2_id', x.seance2_id, 'seance3_id', x.seance3_id, 'seance4_id', x.seance4_id, 'texte', x.texte)), '[]') from progression_cases x where x.promotion_id = p),
    'contrats', (select coalesce(json_agg(json_build_object('id', x.id, 'type', x.type, 'sequence_id', x.sequence_id, 'seance_id', x.seance_id, 'date_eval', x.date_eval, 'forme', x.forme,
        'lieu', x.lieu, 'duree', x.duree, 'titre', x.titre, 'matiere_id', x.matiere_id, 'promotion_id', x.promotion_id, 'coef_resultat', x.coef_resultat)), '[]') from ctr x),
    'criteres', (select coalesce(json_agg(row_to_json(k)), '[]') from crit k),
    'notes', (select coalesce(json_agg(json_build_object('critere_id', n.critere_id, 'eleve_id', n.eleve_id, 'valeur', n.valeur)), '[]') from notes n where n.eleve_id = e and n.critere_id in (select id from crit)),
    'evaluations', (select coalesce(json_agg(json_build_object('id', v.id, 'matiere_id', v.matiere_id, 'libelle', v.libelle, 'date_eval', v.date_eval, 'coefficient', v.coefficient, 'bareme', v.bareme, 'promotion_id', v.promotion_id)), '[]') from evaluations v where v.promotion_id = p),
    'resultats', (select coalesce(json_agg(row_to_json(x)), '[]') from resultats x where x.eleve_id = e),
    'appreciations', ap,
    'documents', (select coalesce(json_agg(json_build_object('id', l.id, 'titre', l.titre, 'genre', case when l.espace = 'biblio' then 'livre' else l.genre end, 'espace', l.espace, 'theme_id', l.theme_id, 'sommaire', l.sommaire, 'savoirs', l.savoirs,
        'pages', l.pages, 'vignette', l.vignette, 'ordre', l.ordre, 'extension', lower(substring(coalesce(nullif(l.chemin, ''), l.lien) from '\.([A-Za-z0-9]{1,5})$')),
        'fichier', (l.chemin <> '' or l.lien <> ''), 'auteur', (select nom from profils where id = l.proprietaire),
        'chemin', case when apercu then l.chemin end, 'lien', case when apercu then l.lien end, 'proprietaire', case when apercu then l.proprietaire end) order by l.ordre, l.titre), '[]') from livres l),
    'dossiers', (select coalesce(json_agg(json_build_object('id', t.id, 'parent_id', t.parent_id, 'nom', t.nom, 'ordre', t.ordre)), '[]') from themes t)
  ) into r;
  return r;
end $$;

-- copie d'une promotion (script 42) : les 4 séances de chaque case
create or replace function public.copier_promotion(source bigint, cible bigint, sequencages boolean, calendrier boolean,
                                                   progression boolean, fiches boolean) returns json
language plpgsql security definer set search_path = public as $$
declare m record; q record; s bigint; r json; n_seq int := 0; n_sem int := 0; n_jours int := 0; n_cases int := 0;
        n_fiches int := 0; n_contrats int := 0; c_old record; c_new bigint;
begin
  if not public.est_admin() then raise exception 'Réservé à l''administrateur.'; end if;
  if source = cible then raise exception 'Choisissez deux promotions différentes.'; end if;
  -- séquençages (par matière, si la matière est vide dans la cible)
  if sequencages then
    for m in select id from matieres loop
      if exists (select 1 from sequences where matiere_id = m.id and promotion_id = cible) then continue; end if;
      for q in select * from sequences where matiere_id = m.id and promotion_id = source order by numero loop
        insert into sequences (promotion_id, matiere_id, numero, intitule, objectif) values (cible, m.id, q.numero, q.intitule, q.objectif) returning id into s;
        insert into seances (sequence_id, numero, titre, duree, objectif_inter, objectifs_ops, cours, cours_lies, ressources, competences, savoirs, prerequis_texte)
        select s, numero, titre, duree, objectif_inter, objectifs_ops, cours, cours_lies, ressources, competences, savoirs, prerequis_texte from seances where sequence_id = q.id;
        n_seq := n_seq + 1;
      end loop;
    end loop;
  end if;
  -- calendrier commun : vacances / autres, apprentis, évènements du jour (mêmes semaines et jours de l'année scolaire)
  if calendrier then
    if not exists (select 1 from progression_semaines where promotion_id = cible) then
      insert into progression_semaines (promotion_id, semaine, vacances, apprentis)
      select cible, semaine, vacances, apprentis from progression_semaines where promotion_id = source;
      get diagnostics n_sem = row_count;
    end if;
    if not exists (select 1 from progression_jours where promotion_id = cible) then
      insert into progression_jours (promotion_id, jour, evenement) select cible, jour, evenement from progression_jours where promotion_id = source;
      get diagnostics n_jours = row_count;
    end if;
  end if;
  -- progression : séances placées (retrouvées par matière, n° de séquence et n° de séance), textes et notes
  if progression then
    for m in select id from matieres loop
      if exists (select 1 from progression_cases where matiere_id = m.id and promotion_id = cible) then continue; end if;
      insert into progression_cases (promotion_id, matiere_id, semaine, seance_id, seance2_id, seance3_id, seance4_id, texte, note)
      select cible, m.id, c.semaine, public.seance_equivalente(c.seance_id, cible), public.seance_equivalente(c.seance2_id, cible),
             public.seance_equivalente(c.seance3_id, cible), public.seance_equivalente(c.seance4_id, cible), c.texte, c.note
      from progression_cases c
      where c.promotion_id = source and c.matiere_id = m.id;
      n_cases := n_cases + (select count(*) from progression_cases where promotion_id = cible and matiere_id = m.id);
    end loop;
  end if;
  -- fiches et contrats (critères et coefficients, sans les notes ni la date)
  if fiches then
    insert into fiches_sequence (sequence_id, activites, situation, prerequis, modalites, ressources, bilan)
    select t.id, f.activites, f.situation, f.prerequis, f.modalites, f.ressources, ''
    from fiches_sequence f join sequences o on o.id = f.sequence_id and o.promotion_id = source
    join sequences t on t.promotion_id = cible and t.matiere_id = o.matiere_id and t.numero = o.numero
    on conflict (sequence_id) do nothing;
    get diagnostics n_fiches = row_count;
    insert into fiches_seance (seance_id, salle, prerequis, materiel, phases, evaluation, differenciation, bilan, maison_avant, maison_apres, activites)
    select tx.id, f.salle, f.prerequis, f.materiel, f.phases, f.evaluation, f.differenciation, '', f.maison_avant, f.maison_apres, f.activites
    from fiches_seance f join seances ox on ox.id = f.seance_id join sequences o on o.id = ox.sequence_id and o.promotion_id = source
    join sequences t on t.promotion_id = cible and t.matiere_id = o.matiere_id and t.numero = o.numero
    join seances tx on tx.sequence_id = t.id and tx.numero = ox.numero
    on conflict (seance_id) do nothing;
    n_fiches := n_fiches + (select count(*) from fiches_seance f join seances x on x.id = f.seance_id join sequences s2 on s2.id = x.sequence_id where s2.promotion_id = cible);
    for c_old in
      select c.*, t.id as cible_seq, tx.id as cible_seance
      from contrats c
      left join sequences o on o.id = c.sequence_id
      left join seances ox on ox.id = c.seance_id left join sequences os on os.id = ox.sequence_id
      left join sequences t on c.type = 'sommatif' and t.promotion_id = cible and t.matiere_id = o.matiere_id and t.numero = o.numero
      left join sequences ts on c.type = 'formatif' and ts.promotion_id = cible and ts.matiere_id = os.matiere_id and ts.numero = os.numero
      left join seances tx on tx.sequence_id = ts.id and tx.numero = ox.numero
      where coalesce(o.promotion_id, os.promotion_id) = source
    loop
      if c_old.type = 'sommatif' and (c_old.cible_seq is null or exists (select 1 from contrats where type = 'sommatif' and sequence_id = c_old.cible_seq)) then continue; end if;
      if c_old.type = 'formatif' and (c_old.cible_seance is null or exists (select 1 from contrats where type = 'formatif' and seance_id = c_old.cible_seance)) then continue; end if;
      insert into contrats (type, sequence_id, seance_id, forme, lieu, organisation, duree)
      values (c_old.type, case when c_old.type = 'sommatif' then c_old.cible_seq end, case when c_old.type = 'formatif' then c_old.cible_seance end,
              c_old.forme, c_old.lieu, c_old.organisation, c_old.duree) returning id into c_new;
      insert into criteres (contrat_id, groupe, groupe_ordre, ordre, texte, coefficient, libre, actif)
      select c_new, groupe, groupe_ordre, ordre, texte, coefficient, libre, actif from criteres where contrat_id = c_old.id;
      n_contrats := n_contrats + 1;
    end loop;
  end if;
  if sequencages then perform public.remapper_prerequis(source, cible); end if;
  return json_build_object('sequences', n_seq, 'semaines', n_sem, 'jours', n_jours, 'cases', n_cases, 'fiches', n_fiches, 'contrats', n_contrats);
end $$;
