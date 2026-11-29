-- =====================================================================================================
-- 51 · Mes QCM : ordre personnalisé des QCM dans chaque dossier.
--   Ranger les QCM (ordre, dossier) ne change pas leur date de modification.
-- À exécuter une fois dans Supabase (SQL Editor → New query → Run). Relancer ne casse rien.
-- Aucune donnée d'élève dans ce script.
-- =====================================================================================================

alter table public.qcm add column if not exists ordre integer;

-- date de modification : seulement si le contenu change (pas pour un simple rangement)
create or replace function public.qcm_maj() returns trigger language plpgsql as $$
begin
  if (to_jsonb(new) - 'ordre' - 'dossier' - 'maj_le') is distinct from (to_jsonb(old) - 'ordre' - 'dossier' - 'maj_le') then new.maj_le := now();
  else new.maj_le := old.maj_le; end if;
  return new;
end $$;
drop trigger if exists cours_maj on public.qcm;
drop trigger if exists qcm_maj on public.qcm;
create trigger qcm_maj before update on public.qcm for each row execute function public.qcm_maj();

-- enregistre l'ordre d'une liste de QCM (les siens seulement), et leur dossier si on le donne
create or replace function public.qcm_ordonner(ids bigint[], dossier text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.est_redacteur() then raise exception 'Réservé aux enseignants.'; end if;
  update qcm q set ordre = t.i, dossier = coalesce(qcm_ordonner.dossier, q.dossier)
  from unnest(ids) with ordinality as t(id, i)
  where q.id = t.id and q.proprietaire = auth.uid();
end $$;
revoke all on function public.qcm_ordonner(bigint[], text) from public, anon;
grant execute on function public.qcm_ordonner(bigint[], text) to authenticated;
