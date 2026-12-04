/**
 * E-mails transactionnels (Supabase Auth) : générés depuis les jetons, sans image ni pixel de suivi, avec une
 * version texte, un appel à l'action lisible dans les deux thèmes et la variable de lien par défaut de Supabase.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrast } from './scripts/color';
import { BRAND_DIR, Tokens } from './scripts/tokens';
import { theme } from './scripts/viz';
import { TRANSACTIONAL_EMAILS } from './scripts/templates';

const read = (rel: string) => readFileSync(join(BRAND_DIR, rel), 'utf8');
const tk = new Tokens();

describe('e-mails transactionnels', () => {
  it('inventaire : confirmation d\'adresse et nouveau mot de passe (les seuls envoyés par le parcours de compte)', () => {
    expect(TRANSACTIONAL_EMAILS.map(m => m.id)).toEqual(['auth-confirm-signup', 'auth-reset-password']);
  });

  for (const m of TRANSACTIONAL_EMAILS) {
    describe(m.id, () => {
      const html = read(`templates/email/${m.id}.html`);
      const text = read(`templates/email/${m.id}.txt`);

      it('HTML sémantique : langue, titre, h1 unique, schéma de couleurs clair et sombre', () => {
        expect(html).toMatch(/<html lang="fr"/);
        expect(html.match(/<h1\b/g)).toHaveLength(1);
        expect(html).toContain('<meta name="color-scheme" content="light dark">');
        expect(html).toContain('@media (prefers-color-scheme: dark)');
        expect(html).toContain(`<title>${m.subject.replace(/'/g, '&#39;')}</title>`);
      });

      it('aucune image, aucun pixel, aucune adresse externe : seul le lien du message', () => {
        expect(html).not.toMatch(/<img\b|background-image|url\(|<script\b|<form\b/i);
        expect(html).not.toMatch(/https?:\/\//);
        expect([...html.matchAll(/href="([^"]+)"/g)].map(x => x[1])).toEqual(['{{ .ConfirmationURL }}', '{{ .ConfirmationURL }}']);
        expect(html).not.toMatch(/unsubscribe|désinscri|newsletter/i);
      });

      it('version texte : même contenu, lien en clair', () => {
        expect(text).toContain(m.title);
        expect(text).toContain('{{ .ConfirmationURL }}');
        m.body.forEach(b => expect(text).toContain(b));
        expect(text).not.toMatch(/<[a-z]/i);
      });
    });
  }

  it('contrastes AA de l\'appel à l\'action et du texte, dans les deux thèmes', () => {
    for (const name of ['light', 'dark'] as const) {
      const t = theme(tk, name);
      expect(contrast(t.onAccent, t.accent), `${name} bouton`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.text1, t.surface), `${name} titre`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.text2, t.surface), `${name} texte`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.text3, t.surface), `${name} note`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
