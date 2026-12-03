-- 0003 : flux PKCE des liens envoyés par e-mail (confirmation d'adresse, récupération du mot de passe)
--
-- Les modèles d'e-mail par défaut de Supabase renvoient, en flux PKCE, vers /auth/confirm?f=<identifiant>&code=<code>.
-- Le serveur échange ce code contre une session avec le vérificateur PKCE créé lors de l'envoi : ce vérificateur
-- n'existe que côté serveur, ici, chiffré (AES-256-GCM) avec une clé dérivée de l'identifiant du flux, qui ne figure
-- que dans le lien de l'e-mail. La ligne n'est trouvable que par l'empreinte de cet identifiant et elle est supprimée
-- au premier usage (lien à usage unique). Accès serveur uniquement (RLS sans politique, rôles du navigateur sans droit).

create table if not exists tessera.auth_flows (
  id_hash text primary key check (char_length(id_hash) = 43),
  kind text not null check (kind in ('signup', 'recovery')),
  payload text not null check (char_length(payload) between 40 and 8000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

comment on table tessera.auth_flows is 'Flux PKCE des liens d''e-mail (vérificateur chiffré, usage unique) ; accès serveur uniquement.';

create index if not exists auth_flows_expires_at on tessera.auth_flows (expires_at);

alter table tessera.auth_flows enable row level security;
