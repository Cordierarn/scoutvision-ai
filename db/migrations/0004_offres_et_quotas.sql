-- 0004 : offres attribuées aux comptes clients et compteurs d'usage (quotas)
--
-- - tessera.plan_assignments : l'offre d'un compte (une ligne au plus par compte). Écrite par le serveur
--   seulement : l'outil d'administration aujourd'hui (source « manual »), la synchronisation de la facturation
--   plus tard (source « billing », après vérification d'un webhook). Jamais par une requête du navigateur.
--   Le nom de l'offre n'est pas une énumération de la base : une offre inconnue du catalogue du serveur vaut
--   l'offre par défaut, et une nouvelle offre s'ajoute sans migration. Sans ligne, ou échéance passée : offre
--   par défaut. Le propriétaire (tessera.owners) ne dépend d'aucune ligne ici.
-- - tessera.usage_counters : usage d'un compte par fonction et par période (« D:2026-12-03 », « M:2026-12 »,
--   heure de Paris). La réservation d'un appel est une seule instruction conditionnelle par compteur
--   (insert … on conflict do update … where used < limite), donc sûre sous concurrence et après un redémarrage.
--   Les lignes des périodes passées restent : elles servent d'historique d'usage.
-- - tessera.usage_totals : usage cumulé de tous les comptes clients par fonction et par période (plafond
--   global de coût).
-- Accès serveur uniquement (RLS sans politique, rôles du navigateur sans droit sur le schéma, voir 0001).

create table if not exists tessera.plan_assignments (
  user_id uuid primary key references tessera.profiles (user_id) on delete cascade,
  plan text not null check (plan ~ '^[a-z][a-z0-9_]{1,31}$'),
  source text not null default 'manual' check (source ~ '^[a-z][a-z0-9_]{1,31}$'),
  valid_until timestamptz,
  assigned_by text not null check (char_length(assigned_by) between 1 and 120),
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table tessera.plan_assignments is 'Offre d''un compte client ; écrite par le serveur seulement (administration, puis facturation).';

create table if not exists tessera.usage_counters (
  user_id uuid not null references tessera.profiles (user_id) on delete cascade,
  feature text not null check (feature ~ '^[a-z][a-z0-9_.]{1,47}$'),
  period text not null check (period ~ '^(D:[0-9]{4}-[0-9]{2}-[0-9]{2}|M:[0-9]{4}-[0-9]{2})$'),
  used integer not null default 0 check (used >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, feature, period)
);

comment on table tessera.usage_counters is 'Usage d''un compte par fonction et par période (quotas) ; accès serveur uniquement.';

create table if not exists tessera.usage_totals (
  feature text not null check (feature ~ '^[a-z][a-z0-9_.]{1,47}$'),
  period text not null check (period ~ '^(D:[0-9]{4}-[0-9]{2}-[0-9]{2}|M:[0-9]{4}-[0-9]{2})$'),
  used integer not null default 0 check (used >= 0),
  updated_at timestamptz not null default now(),
  primary key (feature, period)
);

comment on table tessera.usage_totals is 'Usage cumulé des comptes clients par fonction et par période (plafond global) ; accès serveur uniquement.';

alter table tessera.plan_assignments enable row level security;
alter table tessera.usage_counters enable row level security;
alter table tessera.usage_totals enable row level security;
