import { describe, expect, it } from 'vitest';
import type { AccountMe, ApiResult } from './accountApi';
import {
  LINK_MESSAGES, loginOutcome, mailOutcome, passwordHint, passwordLength, passwordsMatch, requiredEmail, requiredPassword, requiredUsername, RESET_LINK_EXPIRED,
} from './formRules';

const result = (ok: boolean, status: number, data: Record<string, unknown> = {}) => ({ ok, status, data }) as unknown as ApiResult<AccountMe>;

describe('règles de saisie', () => {
  it('champs obligatoires : un message par champ', () => {
    expect(requiredEmail('elian.marchetti@exemple.test')).toBe(true);
    expect(requiredEmail('   ')).toBe('Saisissez votre adresse e-mail.');
    expect(requiredPassword('x')).toBe(true);
    // Un mot de passe fait d'espaces est une saisie : le serveur tranche
    expect(requiredPassword('  ')).toBe(true);
    expect(requiredPassword('')).toBe('Saisissez votre mot de passe.');
    expect(requiredUsername(' compte ')).toBe(true);
    expect(requiredUsername('')).toBe('Saisissez votre identifiant.');
  });

  it('longueur minimale : celle que le serveur remet, jamais une valeur écrite dans la page', () => {
    expect(passwordLength(10)('123456789')).toBe('Mot de passe trop court : 10 caractères au minimum.');
    expect(passwordLength(10)('1234567890')).toBe(true);
    expect(passwordLength(14)('1234567890')).toBe('Mot de passe trop court : 14 caractères au minimum.');
    expect(passwordHint(12)).toBe('12 caractères au minimum, lettres et chiffres ou symboles.');
  });

  it('confirmation : identique au mot de passe, à la casse près', () => {
    expect(passwordsMatch('Abcdefghij1', 'Abcdefghij1')).toBe(true);
    expect(passwordsMatch('abcdefghij1', 'Abcdefghij1')).toBe('Les deux mots de passe ne correspondent pas.');
  });
});

describe('suite d\'une connexion', () => {
  it('accès à l\'application : destination demandée si elle est interne, sinon l\'accueil ; fragment conservé', () => {
    const ok = result(true, 200, { authenticated: true, appAccess: true });
    expect(loginOutcome(ok, '/joueurs?tri=age', '#partage=abc')).toEqual({ kind: 'redirect', to: '/joueurs?tri=age#partage=abc' });
    expect(loginOutcome(ok, null, '')).toEqual({ kind: 'redirect', to: '/' });
    for (const bad of ['https://exemple.invalid/', '//exemple.invalid', '/\\exemple.invalid', '/a/../b']) {
      expect(loginOutcome(ok, bad, ''), bad).toEqual({ kind: 'redirect', to: '/' });
    }
  });

  it('sans accès à l\'application (en attente, suspendu, phase d\'essai) : page du compte, jamais l\'application', () => {
    expect(loginOutcome(result(true, 200, { authenticated: true, appAccess: false }), '/joueurs', '#x')).toEqual({ kind: 'redirect', to: '/compte' });
    expect(loginOutcome(result(true, 200, { authenticated: true }), '/joueurs', '')).toEqual({ kind: 'redirect', to: '/compte' });
  });

  it('réponse réussie sans session : aucune redirection', () => {
    expect(loginOutcome(result(true, 200, {}), '/', '').kind).toBe('error');
  });

  it('identifiants refusés : message du serveur, champs à marquer', () => {
    expect(loginOutcome(result(false, 401, { error: 'Adresse e-mail ou mot de passe incorrect.', code: 'invalid_credentials' }), null, ''))
      .toEqual({ kind: 'error', message: 'Adresse e-mail ou mot de passe incorrect.', unconfirmed: false, credentials: true });
  });

  it('adresse non confirmée : la page propose de renvoyer le lien, les champs ne sont pas en cause', () => {
    expect(loginOutcome(result(false, 403, { error: 'Confirmez votre adresse e-mail avant de vous connecter.', code: 'email_not_confirmed' }), null, ''))
      .toEqual({ kind: 'error', message: 'Confirmez votre adresse e-mail avant de vous connecter.', unconfirmed: true, credentials: false });
  });

  it('réseau coupé ou erreur sans message : texte de repli, champs non marqués', () => {
    expect(loginOutcome(result(false, 0, { error: 'Connexion au serveur impossible. Vérifiez votre réseau et réessayez.' }), null, ''))
      .toEqual({ kind: 'error', message: 'Connexion au serveur impossible. Vérifiez votre réseau et réessayez.', unconfirmed: false, credentials: false });
    expect(loginOutcome(result(false, 500), null, '')).toMatchObject({ message: 'Connexion impossible pour le moment.', credentials: false });
    expect(loginOutcome(result(false, 429, { error: 'Trop de tentatives. Réessayez plus tard.' }), null, '')).toMatchObject({ message: 'Trop de tentatives. Réessayez plus tard.', credentials: false });
  });
});

describe('envoi d\'un lien et liens refusés', () => {
  it('le texte affiché est celui du serveur ; repli sinon', () => {
    expect(mailOutcome(result(true, 200, { message: 'Si un compte existe pour cette adresse, un e-mail vient de lui être envoyé.' })))
      .toEqual({ kind: 'success', text: 'Si un compte existe pour cette adresse, un e-mail vient de lui être envoyé.' });
    expect(mailOutcome(result(true, 200))).toEqual({ kind: 'success', text: 'E-mail envoyé.' });
    expect(mailOutcome(result(false, 429, { error: 'Trop de demandes. Réessayez plus tard.' }))).toEqual({ kind: 'error', text: 'Trop de demandes. Réessayez plus tard.' });
    expect(mailOutcome(result(false, 500))).toEqual({ kind: 'error', text: 'Envoi impossible pour le moment.' });
  });

  it('un message par motif de lien refusé ; un motif inconnu n\'affiche rien', () => {
    expect(Object.keys(LINK_MESSAGES).sort()).toEqual(['indisponible', 'invalide', 'utilise']);
    expect(LINK_MESSAGES['autre']).toBeUndefined();
    expect(RESET_LINK_EXPIRED).toContain('a expiré ou a déjà été utilisé');
  });
});
