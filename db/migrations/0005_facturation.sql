-- 0005 : facturation (Stripe) : état synchronisé des clients et des abonnements, journal des événements reçus
--
-- Stripe reste la source de vérité de la facturation ; ces tables en gardent une copie, écrite par le serveur
-- seulement, après lecture de l'état chez Stripe (webhook vérifié, retour de paiement, rapprochement). Aucune
-- donnée de carte, aucun moyen de paiement, aucune facture n'est stocké ici.
--
-- - tessera.billing_customers : le client Stripe d'un compte, par mode (essai ou réel). L'identité reste celle de
--   Supabase Auth (tessera.profiles) : aucun second système d'identité. Un client Stripe n'appartient qu'à un compte.
--   La suppression d'un profil encore lié à un client Stripe est refusée (un abonnement pourrait continuer d'être
--   prélevé) : on résilie d'abord, puis on délie le compte avec l'outil d'administration.
-- - tessera.billing_subscriptions : dernier état connu de chaque abonnement. `synced_at` est l'instant où la
--   lecture chez Stripe a commencé : une lecture plus ancienne n'écrase jamais une plus récente (événements dans
--   le désordre, traitements simultanés). `plan` est l'offre du catalogue reconnue pour le prix ; null : prix
--   inconnu du serveur, donc aucun droit. Le statut n'est pas une énumération de la base : un statut que le
--   serveur ne connaît pas n'ouvre aucun droit.
-- - tessera.stripe_webhook_events : un événement Stripe n'est traité qu'une fois (clé primaire = son identifiant).
--   Seules ses métadonnées sont gardées, jamais son contenu.
-- Les droits d'un compte se déduisent de ces lignes à la lecture (server/billing/policy.ts) : rien n'est copié
-- dans tessera.plan_assignments, qui reste réservée aux attributions de l'outil d'administration.
-- Accès serveur uniquement (RLS sans politique, rôles du navigateur sans droit sur le schéma, voir 0001).

create table if not exists tessera.billing_customers (
  user_id uuid not null references tessera.profiles (user_id) on delete restrict,
  livemode boolean not null,
  stripe_customer_id text not null check (stripe_customer_id ~ '^cus_[A-Za-z0-9_]{1,120}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, livemode),
  constraint billing_customers_stripe_id_unique unique (stripe_customer_id),
  constraint billing_customers_owner_unique unique (user_id, stripe_customer_id)
);

comment on table tessera.billing_customers is 'Client Stripe d''un compte, par mode ; écrit par le serveur seulement.';

create table if not exists tessera.billing_subscriptions (
  stripe_subscription_id text primary key check (stripe_subscription_id ~ '^sub_[A-Za-z0-9_]{1,120}$'),
  user_id uuid not null,
  stripe_customer_id text not null,
  livemode boolean not null,
  status text not null check (status ~ '^[a-z_]{1,32}$'),
  plan text check (plan is null or plan ~ '^[a-z][a-z0-9_]{1,31}$'),
  stripe_price_id text check (stripe_price_id is null or stripe_price_id ~ '^price_[A-Za-z0-9_]{1,120}$'),
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  cancel_at timestamptz,
  canceled_at timestamptz,
  ended_at timestamptz,
  trial_end timestamptz,
  source text not null default 'stripe' check (source ~ '^[a-z][a-z0-9_]{1,31}$'),
  stripe_created_at timestamptz not null,
  synced_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Un abonnement ne peut être rattaché qu'au compte du client Stripe qui le porte
  constraint billing_subscriptions_customer_fk foreign key (user_id, stripe_customer_id)
    references tessera.billing_customers (user_id, stripe_customer_id) on delete restrict
);

comment on table tessera.billing_subscriptions is 'Dernier état connu des abonnements Stripe ; écrit par le serveur seulement.';

create index if not exists billing_subscriptions_user on tessera.billing_subscriptions (user_id, livemode);

create table if not exists tessera.stripe_webhook_events (
  event_id text primary key check (event_id ~ '^evt_[A-Za-z0-9_]{1,120}$'),
  type text not null check (char_length(type) between 1 and 120),
  livemode boolean not null,
  stripe_created_at timestamptz not null,
  status text not null default 'received' check (status in ('received', 'processed', 'ignored', 'failed')),
  attempts integer not null default 1 check (attempts >= 1),
  stripe_customer_id text check (stripe_customer_id is null or stripe_customer_id ~ '^cus_[A-Za-z0-9_]{1,120}$'),
  error_code text check (error_code is null or char_length(error_code) <= 60),
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

comment on table tessera.stripe_webhook_events is 'Événements Stripe reçus (identifiant, type, issue) ; jamais leur contenu.';

alter table tessera.billing_customers enable row level security;
alter table tessera.billing_subscriptions enable row level security;
alter table tessera.stripe_webhook_events enable row level security;
