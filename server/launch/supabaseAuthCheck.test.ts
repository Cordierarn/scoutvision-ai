/** Comparaison Supabase Auth (scripts/supabase_auth_check.mjs) : fonction pure, sans réseau ni identifiant */
import { describe, expect, it } from 'vitest';
import path from 'node:path';
// @ts-expect-error script ESM sans déclaration de types
import { compareAuthConfig, expectedTemplates } from '../../scripts/supabase_auth_check.mjs';

const ORIGIN = 'https://tessera.exemple.test';
const templates = expectedTemplates(path.resolve(__dirname, '../..'));
const conform = () => ({
  site_url: ORIGIN,
  uri_allow_list: `${ORIGIN}/auth/confirm`,
  mailer_autoconfirm: false,
  external_email_enabled: true,
  disable_signup: true,
  password_min_length: 10,
  smtp_host: 'smtp.exemple.test',
  security_captcha_enabled: false,
  rate_limit_email_sent: 30,
  ...Object.fromEntries(templates.flatMap((t: { subjectField: string; contentField: string; subject: string; html: string }) => [[t.subjectField, t.subject], [t.contentField, t.html]])),
});

describe('comparaison Supabase Auth', () => {
  it('modèles du dépôt : deux e-mails, sujets lus dans <title>', () => {
    expect(templates.map((t: { id: string; subject: string }) => [t.id, t.subject])).toEqual([
      ['auth-confirm-signup', 'Confirmez votre adresse e-mail · Tessera'],
      ['auth-reset-password', 'Choisissez un nouveau mot de passe · Tessera'],
    ]);
  });

  it('instantané des modèles : empreintes des HTML et lien unique {{ .ConfirmationURL }} (un changement de modèle se voit en revue)', () => {
    expect(Object.fromEntries(templates.map((t: { id: string; fingerprint: string }) => [t.id, t.fingerprint]))).toMatchInlineSnapshot(`
      {
        "auth-confirm-signup": "e6b3a4a3356514c7",
        "auth-reset-password": "6d64bb9851775b46",
      }
    `);
    for (const t of templates as Array<{ id: string; html: string }>) {
      const links = [...t.html.matchAll(/href="([^"]*)"/g)].map(m => m[1]);
      expect(links.length, t.id).toBeGreaterThan(0);
      expect(new Set(links), t.id).toEqual(new Set(['{{ .ConfirmationURL }}']));
    }
  });

  it('configuration conforme : aucun écart bloquant', () => {
    expect(compareAuthConfig(conform(), { origin: ORIGIN, signupOpen: false, templates }).blocking).toEqual([]);
  });

  it('adresses de retour : autre hôte, joker d\'hôte ou liste vide refusés', () => {
    for (const list of ['https://pirate.exemple.test/auth/confirm', `${ORIGIN}/auth/confirm,https://*.exemple.test/**`, 'http://localhost:3000/**', '']) {
      const r = compareAuthConfig({ ...conform(), uri_allow_list: list }, { origin: ORIGIN, signupOpen: false, templates });
      expect(r.blocking.join(' '), list).toMatch(/adresse de retour|liste des adresses de retour vide/);
    }
  });

  it('confirmation désactivée, inscriptions ouvertes, mot de passe court, modèle ou sujet modifié, SMTP intégré : écarts', () => {
    const r = compareAuthConfig({
      ...conform(), mailer_autoconfirm: true, disable_signup: false, password_min_length: 6, smtp_host: '',
      mailer_subjects_recovery: 'Reset', mailer_templates_confirmation_content: '<p>autre</p>',
    }, { origin: ORIGIN, signupOpen: false, templates });
    const all = r.blocking.join(' | ');
    for (const m of [/confirmation d'adresse désactivée/, /inscriptions ouvertes/, /longueur minimale/, /auth-reset-password : sujet/, /auth-confirm-signup : modèle différent/, /SMTP personnalisé absent/]) expect(all).toMatch(m);
  });

  it('inscriptions ouvertes voulues (TESSERA_SIGNUP=open) : pas d\'écart sur ce point', () => {
    const r = compareAuthConfig({ ...conform(), disable_signup: false }, { origin: ORIGIN, signupOpen: true, templates });
    expect(r.blocking).toEqual([]);
  });
});
