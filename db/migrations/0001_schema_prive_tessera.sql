-- 0001 : schéma privé de Tessera, fermé aux rôles du navigateur
--
-- Les données SaaS de Tessera vivent dans le schéma `tessera`, jamais dans `public` : l'API de données
-- de Supabase (PostgREST) n'expose que les schémas qu'on lui déclare, et les rôles du navigateur
-- (`anon`, `authenticated`) n'ont aucun droit ici. Seul le serveur Tessera accède à la base.
-- Aucune table métier à ce stade : les tables arrivent avec les fonctions qui en ont besoin
-- (profil applicatif relié à auth.users en Phase 3, etc.).
-- Le schéma et tessera.schema_migrations sont créés par le lanceur de migrations ; ces instructions
-- restent idempotentes.

create schema if not exists tessera;

comment on schema tessera is 'Tessera : données SaaS, accès serveur uniquement (jamais exposé à l''API de données Supabase).';

revoke all on schema tessera from public;
revoke all on all tables in schema tessera from public;
revoke all on all sequences in schema tessera from public;
revoke all on all functions in schema tessera from public;

-- Rôles de Supabase présents seulement sur Supabase : retirés du schéma et des objets futurs
do $$
declare
  r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on schema tessera from %I', r);
      execute format('revoke all on all tables in schema tessera from %I', r);
      execute format('revoke all on all sequences in schema tessera from %I', r);
      execute format('revoke all on all functions in schema tessera from %I', r);
      execute format('alter default privileges in schema tessera revoke all on tables from %I', r);
      execute format('alter default privileges in schema tessera revoke all on sequences from %I', r);
      execute format('alter default privileges in schema tessera revoke all on functions from %I', r);
    end if;
  end loop;
end
$$;

-- Objets futurs du schéma : aucun droit pour PUBLIC par défaut (les fonctions sont exécutables par tous sinon)
alter default privileges in schema tessera revoke all on functions from public;
