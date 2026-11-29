-- =====================================================================================================
-- 50 · Mes QCM : sous-dossiers.
--   Un sous-dossier est noté avec « / » dans le nom du dossier (ex. « Séquence 3/Charpente »).
--   Partager un dossier avec des collègues partage aussi ses sous-dossiers (y compris ceux créés plus tard).
-- À exécuter une fois dans Supabase (SQL Editor → New query → Run), après le script 49. Relancer ne casse rien.
-- Aucune donnée d'élève dans ce script.
-- =====================================================================================================

create or replace function public.qcm_visible(q bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select public.est_redacteur() and exists (select 1 from qcm x where x.id = q and (x.proprietaire = auth.uid() or x.partage_tous
    or exists (select 1 from qcm_partages p where p.qcm_id = x.id and p.destinataire = auth.uid())
    or (x.dossier <> '' and exists (select 1 from qcm_dossiers_partages d where d.proprietaire = x.proprietaire
          and (x.dossier = d.dossier or left(x.dossier, length(d.dossier) + 1) = d.dossier || '/')
          and (d.destinataire = auth.uid() or d.destinataire is null)))));
$$;
