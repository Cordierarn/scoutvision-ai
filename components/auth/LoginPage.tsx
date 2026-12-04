/**
 * Tessera - page de connexion (accès privé, un seul compte)
 *
 * Bundle séparé (login.html) : aucune donnée ni code de l'application n'est chargé avant la
 * connexion. Le mot de passe ne vit que dans le champ du formulaire jusqu'à l'envoi ; la session
 * est ensuite un cookie HttpOnly posé par le serveur. Pas d'inscription, pas de mot de passe
 * oublié, pas de connexion tierce.
 *
 * Même cadre et mêmes champs que les pages de compte (`AuthShell`, `components/ui/Field`), saisie tenue par
 * React Hook Form : une erreur de saisie s'affiche sous son champ, une erreur du serveur (identifiants refusés,
 * trop de tentatives, réseau) est un message du formulaire qui décrit les deux champs.
 */

import React, { useEffect, useId, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { checkSession, login, safeNext } from '../../services/authService';
import { PasswordField, TextField } from '../ui/Field';
import { Notice } from '../ui/Notice';
import { AuthShell, Submit } from './account/AuthShell';
import { requiredPassword, requiredUsername } from './account/formRules';

/** Destination après connexion : ?next= (chemin interne) et fragment d'origine (#partage=…) */
function destination(): string {
  const next = safeNext(new URLSearchParams(window.location.search).get('next'));
  return `${next}${window.location.hash}`;
}

const LoginPage: React.FC = () => {
  const uid = useId();
  const { register, handleSubmit, formState: { errors }, resetField, setFocus } = useForm({ defaultValues: { username: '', password: '' } });
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; credentials: boolean } | null>(null);

  // Déjà connecté (retour arrière, onglet restauré) : directement vers l'application
  useEffect(() => {
    void checkSession().then(r => { if (r.status === 'authenticated' && !r.session.open) window.location.replace(destination()); });
  }, []);

  const submit = handleSubmit(async ({ username, password }) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailure(null);
    const result = await login(username.trim(), password);
    if (!('message' in result)) {
      resetField('password');
      window.location.replace(destination());
      return;
    }
    running.current = false;
    setBusy(false);
    setFailure({ message: result.message, credentials: result.status === 401 });
    if (result.status === 401) {
      resetField('password');
      requestAnimationFrame(() => setFocus('password'));
    }
  });

  const errorId = `${uid}-erreur`;
  const refused = failure?.credentials ? { invalid: true, describedBy: errorId } : {};
  return (
    <AuthShell title="Connexion" titleId={`${uid}-title`} intro="Accès privé." footer={<p className="text-xs">Accès réservé.</p>}>
      <form onSubmit={submit} noValidate aria-busy={busy} className="space-y-4">
        <TextField id={`${uid}-user`} label="Identifiant" type="text" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoFocus required
          error={errors.username?.message} {...refused} {...register('username', { validate: requiredUsername })} />
        <PasswordField id={`${uid}-password`} label="Mot de passe" autoComplete="current-password" required
          error={errors.password?.message} {...refused} {...register('password', { validate: requiredPassword })} />
        {failure && <Notice kind="error" id={errorId}>{failure.message}</Notice>}
        <Submit busy={busy} label="Se connecter" busyLabel="Connexion…" />
      </form>
    </AuthShell>
  );
};

export default LoginPage;
