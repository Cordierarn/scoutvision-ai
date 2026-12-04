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
 *
 * Formulaires : React Hook Form (MIT) tient la saisie (champs non contrôlés : aucune frappe ne redessine la page),
 * applique les règles de `formRules.ts` à l'envoi, porte le focus sur le premier champ en erreur et retire l'erreur
 * d'un champ dès qu'il est corrigé. Chaque erreur de saisie s'affiche sous son champ et lui est reliée ; une erreur
 * du serveur (identifiants refusés, réseau) reste un message du formulaire. Les appels, les messages du serveur et
 * les redirections sont ceux d'avant la phase 5C.7.
 *
 * Les propriétés de ces pages (`search`, `config`, `me`…) ne servent qu'aux tests de rendu : dans le navigateur,
 * tout vient de l'adresse et des réponses du serveur.
 */

import React, { useEffect, useId, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Button, buttonClassName, Spinner } from '../../ui/Button';
import { PasswordField, TextField } from '../../ui/Field';
import { Meter } from '../../ui/Meter';
import { Notice, StatusBadge } from '../../ui/Notice';
import { type ClientEntitlements, scopeSummary } from '../../../services/entitlements';
import { AccountSection, AuthShell, Link, Submit } from './AuthShell';
import { AccountConfig, AccountMe, accountApi, accountPlan, errorOf } from './accountApi';
import { describeQuotas, statusNotice, statusOf, STATUS_VIEW } from './accountView';
import { BillingSection } from './BillingSection';
import {
  type FormMessage, LINK_MESSAGES, type LoginOutcome, loginOutcome, mailOutcome, passwordHint, passwordLength, passwordsMatch,
  requiredEmail, requiredPassword, RESET_LINK_EXPIRED,
} from './formRules';

const currentSearch = () => (typeof window === 'undefined' ? '' : window.location.search);
const go = (path: string) => window.location.assign(path);

const DEFAULT_CONFIG: AccountConfig = { mode: 'legacy', signupOpen: false, passwordMinLength: 10 };

function useConfig(initial?: AccountConfig): AccountConfig | null {
  const [config, setConfig] = useState<AccountConfig | null>(initial ?? null);
  useEffect(() => { void accountApi.config().then(r => setConfig(r.ok ? r.data : DEFAULT_CONFIG)); }, []);
  return config;
}

/** Envoi en cours : un second envoi (Entrée répétée) est ignoré, le bouton reste focalisable */
function useBusy() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  return {
    busy,
    begin: () => { if (running.current) return false; running.current = true; setBusy(true); return true; },
    end: () => { running.current = false; setBusy(false); },
  };
}

const EMAIL_INPUT = { type: 'email', autoComplete: 'email', autoCapitalize: 'none', spellCheck: false } as const;

// ============================================
// CONNEXION
// ============================================

export const AccountLogin: React.FC<{ search?: string; config?: AccountConfig }> = ({ search = currentSearch(), config: initialConfig }) => {
  const uid = useId();
  const config = useConfig(initialConfig);
  const params = new URLSearchParams(search);
  const { register, handleSubmit, formState: { errors }, resetField, setFocus } = useForm({ defaultValues: { email: '', password: '' } });
  const { busy, begin, end } = useBusy();
  const [failure, setFailure] = useState<Extract<LoginOutcome, { kind: 'error' }> | null>(null);
  const linkProblem = LINK_MESSAGES[params.get('lien') ?? ''];
  const justConfirmed = params.get('confirme') === '1';
  const errorId = `${uid}-erreur`;
  const refused = failure?.credentials ? { invalid: true, describedBy: errorId } : {};

  const submit = handleSubmit(async ({ email, password }) => {
    if (!begin()) return;
    setFailure(null);
    const outcome = loginOutcome(await accountApi.login(email.trim(), password), params.get('next'), window.location.hash);
    if (outcome.kind === 'redirect') { resetField('password'); go(outcome.to); return; }
    end();
    setFailure(outcome);
    if (outcome.credentials) { resetField('password'); requestAnimationFrame(() => setFocus('password')); }
  });

  return (
    <AuthShell title="Connexion" titleId={`${uid}-title`} footer={<>
      <Link block href="/compte/mot-de-passe-oublie">Mot de passe oublié ?</Link>
      {config?.signupOpen && <p>Pas encore de compte ? <Link block href="/compte/inscription">Créer un compte</Link></p>}
    </>}>
      <form onSubmit={submit} noValidate aria-busy={busy} className="space-y-4">
        {linkProblem && <Notice kind="error">{linkProblem}</Notice>}
        {justConfirmed && !linkProblem && <Notice kind="success">Adresse e-mail confirmée : connectez-vous.</Notice>}
        <TextField id={`${uid}-email`} label="Adresse e-mail" {...EMAIL_INPUT} autoFocus required
          error={errors.email?.message} {...refused} {...register('email', { validate: requiredEmail })} />
        <PasswordField id={`${uid}-password`} label="Mot de passe" autoComplete="current-password" required
          error={errors.password?.message} {...refused} {...register('password', { validate: requiredPassword })} />
        {failure && (
          <Notice kind="error" id={errorId} action={failure.unconfirmed ? <Link block href="/compte/verification">Renvoyer le lien</Link> : undefined}>{failure.message}</Notice>
        )}
        <Submit busy={busy} label="Se connecter" busyLabel="Connexion…" />
      </form>
    </AuthShell>
  );
};

// ============================================
// INSCRIPTION
// ============================================

export const AccountRegister: React.FC<{ config?: AccountConfig }> = ({ config: initialConfig }) => {
  const uid = useId();
  const config = useConfig(initialConfig);
  const { register, handleSubmit, formState: { errors }, resetField } = useForm({ defaultValues: { displayName: '', email: '', password: '', confirm: '' } });
  const { busy, begin, end } = useBusy();
  const [error, setError] = useState<string | null>(null);
  const min = config?.passwordMinLength ?? DEFAULT_CONFIG.passwordMinLength;

  const submit = handleSubmit(async ({ displayName, email, password }) => {
    if (!begin()) return;
    setError(null);
    const r = await accountApi.signup(email.trim(), password, displayName.trim());
    if (r.ok) { resetField('password'); resetField('confirm'); go('/compte/verification?envoye=1'); return; }
    end();
    setError(errorOf(r, 'Inscription impossible pour le moment.'));
  });

  if (config && !config.signupOpen) {
    return (
      <AuthShell title="Créer un compte" titleId={`${uid}-title`} footer={<Link block href="/compte/connexion">Se connecter</Link>}>
        <Notice kind="info">Les inscriptions sont fermées pour le moment.</Notice>
      </AuthShell>
    );
  }
  return (
    <AuthShell title="Créer un compte" titleId={`${uid}-title`} footer={<p>Déjà un compte ? <Link block href="/compte/connexion">Se connecter</Link></p>}>
      <form onSubmit={submit} noValidate aria-busy={busy} className="space-y-4">
        <TextField id={`${uid}-name`} label="Nom affiché (facultatif)" autoComplete="name" maxLength={80} {...register('displayName')} />
        <TextField id={`${uid}-email`} label="Adresse e-mail" {...EMAIL_INPUT} required
          error={errors.email?.message} {...register('email', { validate: requiredEmail })} />
        <PasswordField id={`${uid}-password`} label="Mot de passe" autoComplete="new-password" required hint={passwordHint(min)}
          error={errors.password?.message} {...register('password', { validate: passwordLength(min), deps: ['confirm'] })} />
        <PasswordField id={`${uid}-confirm`} label="Confirmer le mot de passe" autoComplete="new-password" required
          error={errors.confirm?.message} {...register('confirm', { validate: (value, form) => passwordsMatch(value, form.password) })} />
        {error && <Notice kind="error">{error}</Notice>}
        <Submit busy={busy} label="Créer le compte" busyLabel="Création…" />
        <p className="text-xs leading-relaxed text-ink-3">Un e-mail de confirmation vous sera envoyé. L'accès aux données est ouvert après validation du compte.</p>
      </form>
    </AuthShell>
  );
};

// ============================================
// ADRESSE À CONFIRMER
// ============================================

export const AccountVerify: React.FC<{ search?: string }> = ({ search = currentSearch() }) => {
  const uid = useId();
  const { register, handleSubmit, formState: { errors } } = useForm({ defaultValues: { email: '' } });
  const { busy, begin, end } = useBusy();
  const [message, setMessage] = useState<FormMessage | null>(null);
  const justSent = new URLSearchParams(search).get('envoye') === '1';

  const submit = handleSubmit(async ({ email }) => {
    if (!begin()) return;
    setMessage(null);
    const r = await accountApi.resend(email.trim());
    end();
    setMessage(mailOutcome(r));
  });

  return (
    <AuthShell title="Confirmez votre adresse" titleId={`${uid}-title`} footer={<Link block href="/compte/connexion">Retour à la connexion</Link>}>
      <div className="space-y-4">
        <Notice kind={justSent ? 'success' : 'info'}>
          {justSent ? 'Compte créé. ' : ''}Ouvrez le lien de confirmation envoyé à votre adresse e-mail, puis connectez-vous. Le lien n'est valable qu'une fois.
        </Notice>
        <form onSubmit={submit} noValidate aria-busy={busy} className="space-y-4">
          <TextField id={`${uid}-email`} label="Pas reçu ? Votre adresse e-mail" {...EMAIL_INPUT}
            error={errors.email?.message} {...register('email', { validate: requiredEmail })} />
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

export const AccountForgot: React.FC<{ search?: string }> = ({ search = currentSearch() }) => {
  const uid = useId();
  const { register, handleSubmit, formState: { errors } } = useForm({ defaultValues: { email: '' } });
  const { busy, begin, end } = useBusy();
  const [message, setMessage] = useState<FormMessage | null>(
    new URLSearchParams(search).get('lien') === 'expire' ? { kind: 'error', text: RESET_LINK_EXPIRED } : null,
  );

  const submit = handleSubmit(async ({ email }) => {
    if (!begin()) return;
    setMessage(null);
    const r = await accountApi.recover(email.trim());
    end();
    setMessage(mailOutcome(r));
  });

  return (
    <AuthShell title="Mot de passe oublié" titleId={`${uid}-title`} footer={<Link block href="/compte/connexion">Retour à la connexion</Link>}
      intro="Saisissez l'adresse de votre compte : vous recevrez un lien pour choisir un nouveau mot de passe, à ouvrir dans les minutes qui suivent.">
      <form onSubmit={submit} noValidate aria-busy={busy} className="space-y-4">
        <TextField id={`${uid}-email`} label="Adresse e-mail" {...EMAIL_INPUT} autoFocus required
          error={errors.email?.message} {...register('email', { validate: requiredEmail })} />
        {message && <Notice kind={message.kind}>{message.text}</Notice>}
        <Submit busy={busy} label="Envoyer le lien" busyLabel="Envoi…" />
      </form>
    </AuthShell>
  );
};

// ============================================
// NOUVEAU MOT DE PASSE (après le lien de récupération)
// ============================================

export const AccountResetPassword: React.FC<{ config?: AccountConfig; me?: AccountMe; done?: { othersRevoked: boolean } }> = ({ config: initialConfig, me: initialMe, done: initialDone }) => {
  const uid = useId();
  const config = useConfig(initialConfig);
  const [me, setMe] = useState<AccountMe | null>(initialMe ?? null);
  const { register, handleSubmit, formState: { errors }, reset } = useForm({ defaultValues: { password: '', confirm: '' } });
  const { busy, begin, end } = useBusy();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<null | { othersRevoked: boolean }>(initialDone ?? null);
  const min = config?.passwordMinLength ?? DEFAULT_CONFIG.passwordMinLength;
  useEffect(() => { void accountApi.me().then(r => setMe(r.ok ? r.data : { authenticated: false })); }, []);

  const submit = handleSubmit(async ({ password }) => {
    if (!begin()) return;
    setError(null);
    const r = await accountApi.password(password);
    end();
    if (r.ok) { reset(); setDone({ othersRevoked: r.data.otherSessionsRevoked !== false }); return; }
    setError(errorOf(r, 'Mot de passe non modifié.'));
  });

  return (
    <AuthShell title="Nouveau mot de passe" titleId={`${uid}-title`} footer={<Link block href="/compte">Mon compte</Link>}
      intro={me?.authenticated && !done ? <>Compte : <span className="text-ink-2 break-all">{me.email}</span></> : undefined}>
      {me === null ? <div className="flex justify-center py-2"><Spinner label="Vérification de la session" className="w-5 h-5 text-ink-3" /></div>
        : !me.authenticated ? (
          <Notice kind="error" action={<Link block href="/compte/mot-de-passe-oublie">Demander un nouveau lien</Link>}>Lien expiré ou déjà utilisé.</Notice>
        ) : done ? (
          <Notice kind="success" action={<Link block href="/compte">Continuer</Link>}>
            Mot de passe modifié. {done.othersRevoked ? 'Les autres sessions ont été déconnectées.' : 'La déconnexion des autres appareils n\'a pas pu être confirmée : utilisez « Se déconnecter de tous les appareils » depuis votre compte.'}
          </Notice>
        ) : (
          <form onSubmit={submit} noValidate aria-busy={busy} className="space-y-4">
            <PasswordField id={`${uid}-password`} label="Nouveau mot de passe" autoComplete="new-password" autoFocus required hint={passwordHint(min)}
              error={errors.password?.message} {...register('password', { validate: passwordLength(min), deps: ['confirm'] })} />
            <PasswordField id={`${uid}-confirm`} label="Confirmer le mot de passe" autoComplete="new-password" required
              error={errors.confirm?.message} {...register('confirm', { validate: (value, form) => passwordsMatch(value, form.password) })} />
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

/** Nom affiché : seul champ modifiable du compte */
const NameForm: React.FC<{ id: string; name: string; onSave: (name: string) => Promise<FormMessage> }> = ({ id, name, onSave }) => {
  const { register, handleSubmit } = useForm({ defaultValues: { name } });
  const { busy, begin, end } = useBusy();
  const [message, setMessage] = useState<FormMessage | null>(null);
  const submit = handleSubmit(async values => {
    if (!begin()) return;
    setMessage(null);
    const result = await onSave(values.name.trim());
    end();
    setMessage(result);
  });
  return (
    <form onSubmit={submit} noValidate aria-busy={busy} className="space-y-3">
      <TextField id={id} label="Nom affiché" autoComplete="name" maxLength={80} hint="Visible dans le menu du compte de l'application." {...register('name')} />
      {message && <Notice kind={message.kind}>{message.text}</Notice>}
      <Submit busy={busy} label="Enregistrer le nom" busyLabel="Enregistrement…" variant="secondary" wide={false} />
    </form>
  );
};

const ROW = 'grid grid-cols-1 gap-x-4 gap-y-1 text-[13px] sm:grid-cols-[9rem,1fr] sm:items-center';

/** Page du compte pour un compte donné : n'affiche que ce que le serveur a remis (rendu testé sans navigateur) */
export const AccountProfileView: React.FC<{
  me: AccountMe;
  plan: ClientEntitlements | null;
  confirmed?: boolean;
  /** Section Abonnement (lue à part auprès du serveur) */
  billing?: React.ReactNode;
  onSaveName?: (name: string) => Promise<FormMessage>;
  busy?: 'local' | 'global' | null;
  onLogout?: (scope: 'local' | 'global') => void;
  timeZone?: string;
}> = ({ me, plan, confirmed = false, billing, onSaveName = async () => ({ kind: 'error', text: 'Nom non enregistré.' }), busy = null, onLogout, timeZone }) => {
  const uid = useId();
  const status = STATUS_VIEW[statusOf(me)];
  const notice = statusNotice(me);
  const quotas = describeQuotas(plan, { timeZone });
  const scope = scopeSummary(plan);
  return (
    <AuthShell size="page" title="Mon compte" titleId={`${uid}-title`}
      action={me.appAccess ? <a href="/" className={buttonClassName('secondary', 'md', 'h-10 text-[14px]')}>Ouvrir l'application</a> : undefined}>
      <div className="space-y-4">
        {confirmed && <Notice kind="success">Adresse e-mail confirmée.</Notice>}
        {notice && <Notice kind={notice.kind}>{notice.text}</Notice>}

        <AccountSection title="Profil">
          <dl className="space-y-3">
            <div className={ROW}>
              <dt className="text-ink-3">Adresse e-mail</dt>
              <dd className="text-ink break-all">{me.email}</dd>
            </div>
            <div className={ROW}>
              <dt className="text-ink-3">Statut</dt>
              <dd className="flex flex-wrap items-center gap-2">
                <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                {me.owner && <StatusBadge tone="neutral">Propriétaire</StatusBadge>}
              </dd>
            </div>
          </dl>
          <div className="mt-5 pt-5 border-t border-line">
            <NameForm id={`${uid}-name`} name={me.displayName ?? ''} onSave={onSaveName} />
          </div>
        </AccountSection>

        {plan && plan.plan !== 'owner' && (
          <AccountSection title="Offre">
            <dl className="space-y-3">
              <div className={ROW}>
                <dt className="text-ink-3">Offre</dt>
                <dd className="text-ink font-medium">{plan.label}</dd>
              </div>
              {scope && (
                <div className={ROW}>
                  <dt className="text-ink-3">Données</dt>
                  <dd className="text-ink">{scope}</dd>
                </div>
              )}
            </dl>
            {quotas.map(group => (
              <div key={group.id} className="mt-5 pt-5 border-t border-line" data-quota={group.id}>
                <h3 className="text-[13px] font-semibold text-ink">{group.label}</h3>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  {group.lines.map(line => (
                    <Meter key={line.key} label={line.label} name={`${group.label}, ${line.label.toLowerCase()}`} value={line.used} max={line.limit} valueText={line.valueText} spent={line.spent}>
                      {line.spent ? 'Limite atteinte. ' : ''}{line.resetsAt ? `Remise à zéro le ${line.resetsAt}.` : ''}
                    </Meter>
                  ))}
                </div>
              </div>
            ))}
          </AccountSection>
        )}

        {billing}

        <AccountSection title="Sécurité">
          <div className="space-y-4">
            <div className={ROW}>
              <p className="text-ink-3">Mot de passe</p>
              <p><Link block href="/compte/mot-de-passe-oublie">Recevoir un lien de changement</Link></p>
            </div>
            <div className="pt-4 border-t border-line flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <Button variant="secondary" loading={busy === 'local'} loadingLabel="Déconnexion…" disabled={busy === 'global'} onClick={() => onLogout?.('local')} className="h-10 text-[14px]">Se déconnecter</Button>
              <Button variant="secondary" loading={busy === 'global'} loadingLabel="Déconnexion…" disabled={busy === 'local'} onClick={() => onLogout?.('global')} className="h-10 text-[14px]">Se déconnecter de tous les appareils</Button>
            </div>
          </div>
        </AccountSection>
      </div>
    </AuthShell>
  );
};

export const AccountProfile: React.FC = () => {
  const uid = useId();
  const [me, setMe] = useState<AccountMe | null>(null);
  const [busy, setBusy] = useState<'local' | 'global' | null>(null);
  const [plan, setPlan] = useState<ClientEntitlements | null>(null);
  const confirmed = new URLSearchParams(currentSearch()).get('confirme') === '1';

  useEffect(() => {
    void accountApi.me().then(r => {
      if (r.ok && r.data.authenticated) {
        setMe(r.data);
        // Offre et quotas : seulement pour un compte qui accède à l'application
        if (r.data.appAccess) void accountPlan().then(setPlan);
      } else go('/compte/connexion?next=%2Fcompte');
    });
  }, []);

  const saveName = async (name: string): Promise<FormMessage> => {
    const r = await accountApi.profile(name);
    if (r.ok) { setMe(r.data); return { kind: 'success', text: 'Nom enregistré.' }; }
    return { kind: 'error', text: errorOf(r, 'Nom non enregistré.') };
  };
  const logout = async (scope: 'local' | 'global') => {
    if (busy) return;
    setBusy(scope);
    await accountApi.logout(scope);
    go('/compte/connexion');
  };

  if (!me) {
    return (
      <AuthShell size="page" title="Mon compte" titleId={`${uid}-title`}>
        <div className="sv-panel p-6 flex justify-center"><Spinner label="Chargement du compte" className="w-5 h-5 text-ink-3" /></div>
      </AuthShell>
    );
  }
  return (
    <AccountProfileView me={me} plan={plan} confirmed={confirmed} busy={busy} onSaveName={saveName} onLogout={scope => void logout(scope)}
      billing={<BillingSection plan={plan} onChanged={() => { void accountPlan().then(setPlan); }} />} />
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
