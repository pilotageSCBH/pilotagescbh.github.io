-- =====================================================================================================
-- 49 · Mes QCM : dossiers créés par l'enseignant (même vides) pour ranger ses QCM.
--   Un QCM est rangé dans un dossier par son champ « dossier » (script 30) ; cette table garde en plus les dossiers
--   créés avec « 📁 Nouveau dossier », pour qu'un dossier vide ne disparaisse pas.
-- À exécuter une fois dans Supabase (SQL Editor → New query → Run). Relancer ne casse rien.
-- Aucune donnée d'élève dans ce script.
-- =====================================================================================================

create table if not exists public.qcm_dossiers (
  proprietaire  uuid not null default auth.uid() references public.profils (id) on delete cascade,
  nom           text not null check (length(nom) between 1 and 200),
  cree_le       timestamptz not null default now(),
  primary key (proprietaire, nom)
);
alter table public.qcm_dossiers enable row level security;
revoke all on public.qcm_dossiers from anon;
grant select, insert, update, delete on public.qcm_dossiers to authenticated;
drop policy if exists mien on public.qcm_dossiers;
create policy mien on public.qcm_dossiers for all to authenticated
  using (proprietaire = auth.uid() and public.est_redacteur()) with check (proprietaire = auth.uid() and public.est_redacteur());

-- dossiers déjà utilisés par des QCM : repris dans la table
insert into public.qcm_dossiers (proprietaire, nom)
select distinct proprietaire, dossier from public.qcm where coalesce(dossier, '') <> ''
on conflict do nothing;

-- la sauvegarde complète comprend les dossiers de QCM
create or replace function public.tables_sauvegarde() returns text[] language sql immutable as $$
  select array['activites', 'taches', 'competences', 'savoirs', 'durees', 'matieres', 'enseignants', 'promotions', 'eleves',
               'sequences', 'seances', 'progression_semaines', 'progression_jours', 'progression_cases', 'couverture',
               'fiches_sequence', 'fiches_seance', 'contrats', 'criteres', 'notes', 'commentaires', 'evaluations', 'resultats', 'appreciations',
               'cours', 'cours_partages', 'ressources_reglages', 'biblio_themes', 'biblio_livres', 'biblio_partages',
               'comptes_eleves', 'publications_eleves', 'qcm', 'qcm_partages', 'qcm_dossiers_partages', 'qcm_dossiers', 'qcm_sessions', 'qcm_reponses',
               'qcm_acces_eleves', 'seances_realisees', 'competences_manuelles', 'epreuves', 'annonces'];
$$;
