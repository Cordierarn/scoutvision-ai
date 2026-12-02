-- 0002 : profils applicatifs reliés à Supabase Auth, et propriétaire désigné par le serveur
--
-- L'identité est celle de Supabase Auth (auth.users.id, uuid) : aucune autre base de mots de passe.
-- - tessera.profiles : une ligne par compte (nom affiché, statut d'accès). Statut à l'inscription : pending
--   (compte créé, aucun accès aux données football) ; active : accès à l'application (hors fonctions du
--   propriétaire) ; suspended : plus aucun accès. Seul le serveur (ou l'outil d'administration) change le statut.
-- - tessera.owners : le propriétaire (Pronostics, Labo paris, Laboratoire). Désigné par l'outil d'administration
--   à partir d'un uuid vérifié ; jamais par l'inscription, un e-mail, un nom ou une métadonnée modifiable.
--   Un seul propriétaire au plus (index unique sur une constante).
-- Accès serveur uniquement : RLS activée sans aucune politique (les rôles du navigateur n'ont de toute façon
-- aucun droit sur le schéma, voir 0001).

create table if not exists tessera.profiles (
  user_id uuid primary key,
  display_name text not null default '' check (char_length(display_name) <= 80),
  account_status text not null default 'pending' check (account_status in ('pending', 'active', 'suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table tessera.profiles is 'Profil applicatif d''un compte Supabase Auth ; statut d''accès modifiable par le serveur seulement.';

create table if not exists tessera.owners (
  user_id uuid primary key references tessera.profiles (user_id) on delete cascade,
  granted_at timestamptz not null default now(),
  granted_by text not null check (char_length(granted_by) between 1 and 120),
  note text check (note is null or char_length(note) <= 500)
);

comment on table tessera.owners is 'Propriétaire de Tessera (fonctions privées) ; désigné par l''outil d''administration, jamais par l''inscription.';

create unique index if not exists owners_un_seul on tessera.owners ((true));

-- Sur Supabase : profil supprimé avec le compte d'authentification. Ailleurs (CI, base locale), auth.users
-- n'existe pas et la contrainte n'est pas créée.
do $$
begin
  if to_regclass('auth.users') is not null
     and not exists (select 1 from pg_constraint where conname = 'profiles_user_id_auth_users_fk') then
    alter table tessera.profiles
      add constraint profiles_user_id_auth_users_fk foreign key (user_id) references auth.users (id) on delete cascade;
  end if;
end
$$;

alter table tessera.profiles enable row level security;
alter table tessera.owners enable row level security;
