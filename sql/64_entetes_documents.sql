-- =====================================================================================================
-- 64 · En-têtes des documents pédagogiques modifiables à la main (matière, enseignant, promotion, effectif,
--      volume, durée…) : la valeur saisie ne vaut que pour ce document ; le séquençage ne change pas.
-- À exécuter une fois dans Supabase (SQL Editor → New query → Run). Relancer le script ne casse rien.
-- =====================================================================================================
create table if not exists public.entetes_docs (
  cle          text primary key check (length(cle) <= 60),   -- 'preparation:12', 'deroulement:34', 'formatif:34', 'sommatif:12', 'contrat:56'
  promotion_id bigint references public.promotions(id) on delete cascade,
  matiere_id   bigint references public.matieres(id) on delete cascade,
  valeurs      jsonb not null default '{}'::jsonb check (jsonb_typeof(valeurs) = 'object' and length(valeurs::text) <= 4000),
  modifie_le   timestamptz not null default now()
);
alter table public.entetes_docs enable row level security;
drop policy if exists lecture on public.entetes_docs;
drop policy if exists ecriture on public.entetes_docs;
create policy lecture on public.entetes_docs for select to authenticated using (public.est_actif());
create policy ecriture on public.entetes_docs for all to authenticated
  using (public.est_admin() or public.enseigne_matiere(matiere_id))
  with check (public.est_admin() or public.enseigne_matiere(matiere_id));
grant select, insert, update, delete on public.entetes_docs to authenticated;

-- bouton « Annuler » : journal des modifications
do $$
declare d text; n text;
begin
  select pg_get_functiondef(o.oid) into d from pg_proc o where o.oid = 'public.contexte_ligne(text, jsonb)'::regprocedure;
  if position('entetes_docs' in d) = 0 then
    n := replace(d, '  when ''annonces'' then', '  when ''entetes_docs'' then
    p := (j->>''promotion_id'')::bigint; m := (j->>''matiere_id'')::bigint; c := ''En-tête de document'';
  when ''annonces'' then');
    if n <> d then execute n; end if;
  end if;
end $$;
drop trigger if exists journal on public.entetes_docs;
create trigger journal after insert or update or delete on public.entetes_docs for each row execute function public.noter_journal();
