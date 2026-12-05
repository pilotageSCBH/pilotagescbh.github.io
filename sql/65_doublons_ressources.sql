-- =====================================================================================================
-- 65 · Ressources en double (ou triple) : fiches et dossiers créés plusieurs fois pour le même fichier de Nuage
--      (synchronisations automatiques lancées en même temps). Ce script :
--      1) fusionne les dossiers en double (même propriétaire, même espace, même dossier Nuage) ;
--      2) fusionne les fiches en double (même propriétaire, même espace, même fichier Nuage) : on garde la fiche
--         la plus complète ; partages, publications aux élèves, QCM, consultations et liens du séquençage la suivent ;
--      3) empêche que cela se reproduise (index uniques).
-- À exécuter une fois dans Supabase (SQL Editor → New query → Run). Relancer le script ne casse rien.
-- =====================================================================================================
do $$
declare g record; d bigint;
begin
  -- 1) dossiers : on garde le plus ancien
  for g in select proprietaire, espace, dossier, min(id) garde, array_agg(id order by id) ids
           from biblio_themes where dossier <> '' group by 1, 2, 3 having count(*) > 1 loop
    foreach d in array g.ids loop
      continue when d = g.garde;
      update biblio_livres set theme_id = g.garde where theme_id = d;
      update biblio_themes set parent_id = g.garde where parent_id = d;
      delete from biblio_partages p where p.theme_id = d and exists (select 1 from biblio_partages q where q.theme_id = g.garde and q.destinataire is not distinct from p.destinataire);
      update biblio_partages set theme_id = g.garde where theme_id = d;
      delete from publications_eleves p where p.theme_id = d and exists (select 1 from publications_eleves q where q.theme_id = g.garde and q.promotion_id = p.promotion_id);
      update publications_eleves set theme_id = g.garde where theme_id = d;
      delete from biblio_themes where id = d;
    end loop;
  end loop;

  -- 2) fiches : on garde la plus complète (sommaire, savoirs, couverture), sinon la plus ancienne
  for g in select proprietaire, espace, chemin,
                  (array_agg(id order by (jsonb_array_length(sommaire) > 0)::int + (cardinality(savoirs) > 0)::int + (vignette <> '')::int desc, id))[1] garde,
                  array_agg(id order by id) ids
           from biblio_livres where chemin <> '' group by 1, 2, 3 having count(*) > 1 loop
    foreach d in array g.ids loop
      continue when d = g.garde;
      delete from biblio_partages p where p.livre_id = d and exists (select 1 from biblio_partages q where q.livre_id = g.garde and q.destinataire is not distinct from p.destinataire);
      update biblio_partages set livre_id = g.garde where livre_id = d;
      delete from publications_eleves p where p.livre_id = d and exists (select 1 from publications_eleves q where q.livre_id = g.garde and q.promotion_id = p.promotion_id);
      update publications_eleves set livre_id = g.garde where livre_id = d;
      update qcm set livre_id = g.garde where livre_id = d;
      update consultations_eleves set livre_id = g.garde where livre_id = d;
      -- liens du séquençage (cours mobilisés, ressources) : l'identifiant remplacé, sans doublon dans la séance
      update seances x set cours_lies = (
          select coalesce(jsonb_agg(e order by o), '[]') from (
            select distinct on ((e ->> 'id')) e, o from (
              select case when (c ->> 'id') = d::text then jsonb_set(c, '{id}', to_jsonb(g.garde)) else c end e, o
              from jsonb_array_elements(x.cours_lies) with ordinality t(c, o)) z
            order by (e ->> 'id'), o) u)
        where exists (select 1 from jsonb_array_elements(x.cours_lies) c where (c ->> 'id') = d::text);
      delete from biblio_livres where id = d;
    end loop;
  end loop;
end $$;

-- 3) plus jamais deux fiches pour le même fichier, ni deux dossiers pour le même dossier Nuage
create unique index if not exists biblio_livres_fichier_unique on public.biblio_livres (proprietaire, espace, chemin) where chemin <> '';
create unique index if not exists biblio_themes_dossier_unique on public.biblio_themes (proprietaire, espace, dossier) where dossier <> '';
