/**
 * Tessera - pages des comptes Supabase (bundle public login.html, sans code ni donnée de l'application)
 *
 *   /compte/connexion            connexion par e-mail
 *   /compte/inscription          création de compte (si les inscriptions sont ouvertes)
 *   /compte/verification         adresse à confirmer, nouvel envoi du lien
 *   /compte/mot-de-passe-oublie  lien de réinitialisation
 *   /compte/nouveau-mot-de-passe nouveau mot de passe (session ouverte par le lien de l'e-mail)
 *   /compte                      profil, statut, offre et abonnement, déconnexion
 * Le serveur vérifie tout (session, statut, droits) : ces pages ne font qu'afficher ses réponses.
 */

import React, { useEffect, useId, useRef, useState } from 'react';
import { safeNext } from '../../../services/authService';
import { AuthShell, Field, Link, Notice, PasswordField, Submit } from './AuthShell';
import { AccountConfig, AccountMe, accountApi, accountPlan, errorOf } from './accountApi';
import { BillingSection } from './BillingSection';
import { type ClientEntitlements, scopeSummary } from '../../../services/entitlements';

const query = () => new URLSearchParams(window.location.search);
const go = (path: string) => window.location.assign(path);

function useConfig(): AccountConfig | null {
  const [config, setConfig] = useState<AccountConfig | null>(null);
  useEffect(() => { void accountApi.config().then(r => setConfig(r.ok ? r.data : { mode: 'legacy', signupOpen: false, passwordMinLength: 10 })); }, []);
  return config;
}

const LINK_MESSAGES: Record<string, string> = {
  invalide: 'Ce lien n\'est plus valide (déjà utilisé ou expiré). Demandez-en un nouveau.',
  utilise: 'Ce lien a déjà été utilisé ou a expiré. Si vous venez de confirmer votre adresse, connectez-vous.',
  indisponible: 'Le service de connexion est indisponible pour le moment. Réessayez dans un instant.',
};

// ============================================
// CONNEXION
// ============================================

export const AccountLogin: React.FC = () => {
  const uid = useId();
  const config = useConfig();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const linkProblem = LINK_MESSAGES[query().get('lien') ?? ''];
  const justConfirmed = query().get('confirme') === '1';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!email.trim() || !password) { setError('Saisissez votre adresse e-mail et votre mot de passe.'); return; }
    setBusy(true); setError(null); setUnconfirmed(false);
    const r = await accountApi.login(email.trim(), password);
    if (r.ok && r.data.authenticated) {
      setPassword('');
      // Accès à l'application : destination demandée (chemin interne) ; sinon page du compte
      go(r.data.appAccess ? `${safeNext(query().get('next'))}${window.location.hash}` : '/compte');
      return;
    }
    setBusy(false);
    setUnconfirmed(r.data.code === 'email_not_confirmed');
    setError(errorOf(r, 'Connexion impossible pour le moment.'));
    if (r.status === 401) { setPassword(''); requestAnimationFrame(() => passwordRef.current?.focus()); }
  };

  return (
    <AuthShell title="Connexion" titleId={`${uid}-title`} footer={<>
      <p><Link href="/compte/mot-de-passe-oublie">Mot de passe oublié ?</Link></p>
      {config?.signupOpen && <p>Pas encore de compte ? <Link href="/compte/inscription">Créer un compte</Link></p>}
    </>}>
      <form onSubmit={submit} noValidate aria-busy={busy} className="space-y-4">
        {linkProblem && <Notice kind="error">{linkProblem}</Notice>}
        {justConfirmed && !linkProblem && <Notice kind="success">Adresse e-mail confirmée : connectez-vous.</Notice>}
        <Field id={`${uid}-email`} label="Adresse e-mail" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} autoFocus
          required value={email} onChange={e => setEmail(e.target.value)} invalid={!!error} />
        <PasswordField ref={passwordRef} id={`${uid}-password`} label="Mot de passe" autoComplete="current-password" required
          value={password} onChange={e => setPassword(e.target.value)} invalid={!!error} />
        {error && <Notice kind="error">{error}{unconfirmed && <> <Link href="/compte/verification">Renvoyer le lien</Link></>}</Notice>}
        <Submit busy={busy} label="Se connecter" busyLabel="Connexion…" />
      </form>
    </AuthShell>
  );
};

// ============================================
// INSCRIPTION
// ============================================

export const AccountRegister: React.FC = () => {
  const uid = useId();
  const config = useConfig();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const min = config?.passwordMinLength ?? 10;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!email.trim()) { setError('Saisissez votre adresse e-mail.'); return; }
    if (password.length < min) { setError(`Mot de passe trop court : ${min} caractères au minimum.`); return; }
    if (password !== confirm) { setError('Les deux mots de passe ne correspondent pas.'); return; }
    setBusy(true); setError(null);
    const r = await accountApi.signup(email.trim(), password, displayName.trim());
    if (r.ok) { setPassword(''); setConfirm(''); go('/compte/verification?envoye=1'); return; }
    setBusy(false);
    setError(errorOf(r, 'Inscription impossible pour le moment.'));
  };

  if (config && !config.signupOpen) {
    return (
      <AuthShell title="Créer un compte" titleId={`${uid}-title`} footer={<p><Link href="/compte/connexion">Se connecter</Link></p>}>
        <Notice kind="info">Les inscriptions sont fermées pour le moment.</Notice>
      </AuthShell>
    );
  }
  return (
    <AuthShell title="Créer un compte" titleId={`${uid}-title`} footer={<p>Déjà un compte ? <Link href="/compte/connexion">Se connecter</Link></p>}>
      <form onSubmit={submit} noValidate aria-busy={busy} className="space-y-4">
        <Field id={`${uid}-name`} label="Nom affiché (facultatif)" autoComplete="name" maxLength={80} value={displayName} onChange={e => setDisplayName(e.target.value)} />
        <Field id={`${uid}-email`} label="Adresse e-mail" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} required
          value={email} onChange={e => setEmail(e.target.value)} invalid={!!error} />
        <PasswordField id={`${uid}-password`} label="Mot de passe" autoComplete="new-password" required value={password}
          onChange={e => setPassword(e.target.value)} hint={`${min} caractères au minimum, lettres et chiffres ou symboles.`} invalid={!!error} />
        <PasswordField id={`${uid}-confirm`} label="Confirmer le mot de passe" autoComplete="new-password" required value={confirm}
          onChange={e => setConfirm(e.target.value)} invalid={!!error && password !== confirm} />
        {error && <Notice kind="error">{error}</Notice>}
        <Submit busy={busy} label="Créer le compte" busyLabel="Création…" />
        <p className="text-2xs text-ink-4">Un e-mail de confirmation vous sera envoyé. L'accès aux données est ouvert après validation du compte.</p>
      </form>
    </AuthShell>
  );
};

// ============================================
// ADRESSE À CONFIRMER
// ============================================

export const AccountVerify: React.FC = () => {
  const uid = useId();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const justSent = query().get('envoye') === '1';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !email.trim()) return;
    setBusy(true); setMessage(null);
    const r = await accountApi.resend(email.trim());
    setBusy(false);
    setMessage(r.ok ? { kind: 'success', text: r.data.message ?? 'E-mail envoyé.' } : { kind: 'error', text: errorOf(r, 'Envoi impossible pour le moment.') });
  };

  return (
    <AuthShell title="Confirmez votre adresse" titleId={`${uid}-title`} footer={<p><Link href="/compte/connexion">Retour à la connexion</Link></p>}>
      <div className="space-y-4">
        <Notice kind={justSent ? 'success' : 'info'}>
          {justSent ? 'Compte créé. ' : ''}Ouvrez le lien de confirmation envoyé à votre adresse e-mail, puis connectez-vous. Le lien n'est valable qu'une fois.
        </Notice>
        <form onSubmit={submit} noValidate aria-busy={busy} className="space-y-4">
          <Field id={`${uid}-email`} label="Pas reçu ? Votre adresse e-mail" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false}
            value={email} onChange={e => setEmail(e.target.value)} />
          {message && <Notice kind={message.kind}>{message.text}</Notice>}
          <Submit busy={busy} label="Renvoyer le lien" busyLabel="Envoi…" variant="secondary" />
        </form>
      </div>
    </AuthShell>
  );
};

// ============================================
// MOT DE PASSE OUBLIÉ
// ============================================

export const AccountForgot: React.FC = () => {
  const uid = useId();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(
    query().get('lien') === 'expire' ? { kind: 'error', text: 'Ce lien de réinitialisation a expiré ou a déjà été utilisé : demandez-en un nouveau et ouvrez-le dans les minutes qui suivent.' } : null,
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!email.trim()) { setMessage({ kind: 'error', text: 'Saisissez votre adresse e-mail.' }); return; }
    setBusy(true); setMessage(null);
    const r = await accountApi.recover(email.trim());
    setBusy(false);
    setMessage(r.ok ? { kind: 'success', text: r.data.message ?? 'E-mail envoyé.' } : { kind: 'error', text: errorOf(r, 'Envoi impossible pour le moment.') });
  };

  return (
    <AuthShell title="Mot de passe oublié" titleId={`${uid}-title`} footer={<p><Link href="/compte/connexion">Retour à la connexion</Link></p>}>
      <form onSubmit={submit} noValidate aria-busy={busy} className="space-y-4">
        <p className="text-[13px] text-ink-3">Saisissez l'adresse de votre compte : vous recevrez un lien pour choisir un nouveau mot de passe, à ouvrir dans les minutes qui suivent.</p>
        <Field id={`${uid}-email`} label="Adresse e-mail" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} autoFocus required
          value={email} onChange={e => setEmail(e.target.value)} />
        {message && <Notice kind={message.kind}>{message.text}</Notice>}
        <Submit busy={busy} label="Envoyer le lien" busyLabel="Envoi…" />
      </form>
    </AuthShell>
  );
};

// ============================================
// NOUVEAU MOT DE PASSE (après le lien de récupération)
// ============================================

export const AccountResetPassword: React.FC = () => {
  const uid = useId();
  const config = useConfig();
  const [me, setMe] = useState<AccountMe | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<null | { othersRevoked: boolean }>(null);
  const min = config?.passwordMinLength ?? 10;
  useEffect(() => { void accountApi.me().then(r => setMe(r.ok ? r.data : { authenticated: false })); }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (password.length < min) { setError(`Mot de passe trop court : ${min} caractères au minimum.`); return; }
    if (password !== confirm) { setError('Les deux mots de passe ne correspondent pas.'); return; }
    setBusy(true); setError(null);
    const r = await accountApi.password(password);
    setBusy(false);
    if (r.ok) { setPassword(''); setConfirm(''); setDone({ othersRevoked: r.data.otherSessionsRevoked !== false }); return; }
    setError(errorOf(r, 'Mot de passe non modifié.'));
  };

  return (
    <AuthShell title="Nouveau mot de passe" titleId={`${uid}-title`} footer={<p><Link href="/compte">Mon compte</Link></p>}>
      {me === null ? <div role="status" aria-label="Vérification de la session" className="mx-auto w-5 h-5 border-2 border-line-strong border-t-accent rounded-full animate-spin" />
        : !me.authenticated ? (
          <Notice kind="error">Lien expiré ou déjà utilisé. <Link href="/compte/mot-de-passe-oublie">Demander un nouveau lien</Link></Notice>
        ) : done ? (
          <Notice kind="success">
            Mot de passe modifié. {done.othersRevoked ? 'Les autres sessions ont été déconnectées.' : 'La déconnexion des autres appareils n\'a pas pu être confirmée : utilisez « Se déconnecter de tous les appareils » depuis votre compte.'}{' '}
            <Link href="/compte">Continuer</Link>
          </Notice>
        ) : (
          <form onSubmit={submit} noValidate aria-busy={busy} className="space-y-4">
            <p className="text-[13px] text-ink-3">Compte : {me.email}</p>
            <PasswordField id={`${uid}-password`} label="Nouveau mot de passe" autoComplete="new-password" autoFocus required value={password}
              onChange={e => setPassword(e.target.value)} hint={`${min} caractères au minimum, lettres et chiffres ou symboles.`} invalid={!!error} />
            <PasswordField id={`${uid}-confirm`} label="Confirmer le mot de passe" autoComplete="new-password" required value={confirm}
              onChange={e => setConfirm(e.target.value)} invalid={!!error && password !== confirm} />
            {error && <Notice kind="error">{error}</Notice>}
            <Submit busy={busy} label="Enregistrer" busyLabel="Enregistrement…" />
          </form>
        )}
    </AuthShell>
  );
};

// ============================================
// COMPTE
// ============================================

const STATUS_LABELS: Record<NonNullable<AccountMe['status']>, string> = {
  unverified: 'Adresse e-mail non confirmée',
  pending: 'En attente d\'activation',
  active: 'Actif',
  suspended: 'Suspendu',
};

export const AccountProfile: React.FC = () => {
  const uid = useId();
  const [me, setMe] = useState<AccountMe | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<'name' | 'local' | 'global' | null>(null);
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const confirmed = query().get('confirme') === '1';
  const [plan, setPlan] = useState<ClientEntitlements | null>(null);

  useEffect(() => {
    void accountApi.me().then(r => {
      if (r.ok && r.data.authenticated) {
        setMe(r.data); setName(r.data.displayName ?? '');
        // Offre et quotas : seulement pour un compte qui accède à l'application
        if (r.data.appAccess) void accountPlan().then(setPlan);
      } else go('/compte/connexion?next=%2Fcompte');
    });
  }, []);

  const saveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy('name'); setMessage(null);
    const r = await accountApi.profile(name.trim());
    setBusy(null);
    if (r.ok) { setMe(r.data); setMessage({ kind: 'success', text: 'Nom enregistré.' }); } else setMessage({ kind: 'error', text: errorOf(r, 'Nom non enregistré.') });
  };
  const logout = async (scope: 'local' | 'global') => {
    setBusy(scope);
    await accountApi.logout(scope);
    go('/compte/connexion');
  };

  if (!me) {
    return (
      <AuthShell title="Mon compte" titleId={`${uid}-title`}>
        <div role="status" aria-label="Chargement du compte" className="mx-auto w-5 h-5 border-2 border-line-strong border-t-accent rounded-full animate-spin" />
      </AuthShell>
    );
  }
  const status = me.status ?? 'pending';
  return (
    <AuthShell title="Mon compte" titleId={`${uid}-title`} footer={me.appAccess ? <p><Link href="/">Ouvrir l'application</Link></p> : undefined}>
      <div className="space-y-5">
        {confirmed && <Notice kind="success">Adresse e-mail confirmée.</Notice>}
        <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-2 text-[13px]">
          <dt className="text-ink-3">Adresse</dt><dd className="text-ink break-all">{me.email}</dd>
          <dt className="text-ink-3">Statut</dt>
          <dd className="text-ink">{STATUS_LABELS[status]}{me.owner && <span className="ml-2 sv-label text-accent">Propriétaire</span>}</dd>
          {plan && plan.plan !== 'owner' && <>
            <dt className="text-ink-3">Offre</dt>
            <dd className="text-ink">{plan.label}{scopeSummary(plan) && <span className="text-ink-3"> ({scopeSummary(plan)})</span>}</dd>
            {plan.quotas?.filter(q => q.limit !== null && q.limit > 0).map(q => (
              <React.Fragment key={`${q.id}-${q.period}`}>
                <dt className="text-ink-3">{q.label}</dt>
                <dd className="text-ink">{(q.remaining ?? 0).toLocaleString('fr-FR')} sur {(q.limit ?? 0).toLocaleString('fr-FR')} {q.period === 'day' ? 'restantes aujourd\'hui' : 'restantes ce mois-ci'}</dd>
              </React.Fragment>
            ))}
          </>}
        </dl>
        {!me.owner && <BillingSection plan={plan} onChanged={() => { void accountPlan().then(setPlan); }} />}
        {status === 'pending' && <Notice kind="info">Votre compte est créé. L'accès aux données football est ouvert après validation par l'équipe.</Notice>}
        {status === 'suspended' && <Notice kind="error">Ce compte est suspendu : l'accès à l'application est fermé.</Notice>}
        {status === 'active' && me.mode === 'supabase_test' && <Notice kind="info">Comptes en phase d'essai : l'application reste accessible par la connexion habituelle.</Notice>}

        <form onSubmit={saveName} noValidate aria-busy={busy === 'name'} className="space-y-3">
          <Field id={`${uid}-name`} label="Nom affiché" autoComplete="name" maxLength={80} value={name} onChange={e => setName(e.target.value)} />
          <Submit busy={busy === 'name'} label="Enregistrer le nom" busyLabel="Enregistrement…" variant="secondary" />
        </form>
        {message && <Notice kind={message.kind}>{message.text}</Notice>}

        <div className="pt-4 border-t border-line space-y-2">
          <p className="text-[13px] text-ink-3">Mot de passe : <Link href="/compte/mot-de-passe-oublie">recevoir un lien de changement</Link></p>
          <button type="button" disabled={!!busy} onClick={() => void logout('local')} className="sv-btn sv-btn-secondary w-full h-10 text-[14px]">
            {busy === 'local' ? 'Déconnexion…' : 'Se déconnecter'}
          </button>
          <button type="button" disabled={!!busy} onClick={() => void logout('global')} className="sv-btn sv-btn-secondary w-full h-10 text-[14px]">
            {busy === 'global' ? 'Déconnexion…' : 'Se déconnecter de tous les appareils'}
          </button>
        </div>
      </div>
    </AuthShell>
  );
};

/** Page selon le chemin (bundle public) ; null : chemin hors des pages de compte */
export function accountPageFor(pathname: string): React.FC | null {
  const p = pathname.replace(/\/+$/, '') || '/';
  return ({
    '/compte': AccountProfile,
    '/compte/connexion': AccountLogin,
    '/compte/inscription': AccountRegister,
    '/compte/verification': AccountVerify,
    '/compte/mot-de-passe-oublie': AccountForgot,
    '/compte/nouveau-mot-de-passe': AccountResetPassword,
  } as Record<string, React.FC>)[p] ?? null;
}
