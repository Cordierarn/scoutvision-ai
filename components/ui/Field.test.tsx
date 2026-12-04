import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FieldError, PasswordField, TextField } from './Field';
import { Meter } from './Meter';
import { Notice, StatusBadge } from './Notice';

const attr = (html: string, tag: string, name: string) => new RegExp(`<${tag}[^>]*\\s${name}="([^"]*)"`).exec(html)?.[1] ?? null;

describe('champ de formulaire', () => {
  it('libellé relié au champ ; sans erreur, ni aria-invalid ni description', () => {
    const html = renderToStaticMarkup(<TextField id="f1" label="Adresse e-mail" type="email" name="email" />);
    expect(html).toContain('<label for="f1"');
    expect(html).toContain('Adresse e-mail');
    expect(attr(html, 'input', 'id')).toBe('f1');
    expect(attr(html, 'input', 'name')).toBe('email');
    expect(html).not.toContain('aria-invalid');
    expect(html).not.toContain('aria-describedby');
    // La zone d'erreur existe avant l'erreur : un message qui arrive est annoncé
    expect(html).toContain('aria-live="polite"');
  });

  it('erreur sous le champ : champ invalide, décrit par l\'aide puis par l\'erreur, avec un signe', () => {
    const html = renderToStaticMarkup(<TextField id="f2" label="Mot de passe" hint="10 caractères au minimum." error="Mot de passe trop court : 10 caractères au minimum." />);
    expect(attr(html, 'input', 'aria-invalid')).toBe('true');
    expect(attr(html, 'input', 'aria-describedby')).toBe('f2-aide f2-erreur');
    expect(html).toContain('<p id="f2-aide"');
    expect(html).toContain('<p id="f2-erreur"');
    expect(html).toContain('Mot de passe trop court : 10 caractères au minimum.');
    // Le signe accompagne le texte : la couleur ne dit pas seule l'erreur
    expect(/<p id="f2-erreur"[^>]*><svg[^>]*aria-hidden="true"/.test(html)).toBe(true);
  });

  it('erreur du formulaire (identifiants refusés) : champ invalide et décrit par ce message, sans le répéter', () => {
    const html = renderToStaticMarkup(<TextField id="f3" label="Identifiant" invalid describedBy="form-erreur" />);
    expect(attr(html, 'input', 'aria-invalid')).toBe('true');
    expect(attr(html, 'input', 'aria-describedby')).toBe('form-erreur');
    expect(html).not.toContain('f3-erreur');
  });

  it('aucun texte sous 12 px dans un champ', () => {
    const html = renderToStaticMarkup(<PasswordField id="f4" label="Mot de passe" hint="Aide" error="Erreur" />);
    expect(html).not.toContain('text-2xs');
    expect(html).not.toMatch(/text-\[(9|10|11)px\]/);
  });

  it('mot de passe : masqué par défaut, bouton nommé qui dit son état et désigne le champ', () => {
    const html = renderToStaticMarkup(<PasswordField id="f5" label="Mot de passe" autoComplete="current-password" />);
    expect(attr(html, 'input', 'type')).toBe('password');
    expect(attr(html, 'button', 'aria-pressed')).toBe('false');
    expect(attr(html, 'button', 'aria-controls')).toBe('f5');
    expect(attr(html, 'button', 'aria-label')).toBe('Afficher le mot de passe');
    expect(attr(html, 'button', 'type')).toBe('button');
  });

  it('zone d\'erreur vide tant qu\'il n\'y a pas de message', () => {
    expect(renderToStaticMarkup(<FieldError id="f6" />)).toBe('<div aria-live="polite" data-field-error=""></div>');
  });
});

describe('message d\'état et badge de statut', () => {
  it('erreur annoncée tout de suite, les autres messages poliment ; chaque ton a son signe', () => {
    for (const kind of ['error', 'success', 'warning', 'info'] as const) {
      const html = renderToStaticMarkup(<Notice kind={kind}>Texte</Notice>);
      expect(attr(html, 'div', 'role')).toBe(kind === 'error' ? 'alert' : 'status');
      expect(html).toContain('<svg');
      expect(html).toContain('Texte');
    }
  });

  it('titre et action facultatifs', () => {
    const html = renderToStaticMarkup(<Notice kind="error" id="n1" title="Lien expiré" action={<a href="/compte/mot-de-passe-oublie">Demander un nouveau lien</a>}>Demandez-en un nouveau.</Notice>);
    expect(html).toContain('id="n1"');
    expect(html).toContain('Lien expiré');
    expect(html).toContain('href="/compte/mot-de-passe-oublie"');
  });

  it('badge : libellé en clair et signe propre à chaque ton', () => {
    const icons = new Set<string>();
    for (const tone of ['positive', 'warning', 'negative', 'pending'] as const) {
      const html = renderToStaticMarkup(<StatusBadge tone={tone}>Statut</StatusBadge>);
      expect(html).toContain(`data-status="${tone}"`);
      expect(html).toContain('Statut');
      icons.add(/<svg[^>]*class="([^"]*)"/.exec(html)?.[1].split(' ').find(c => c.startsWith('lucide-') && c !== 'lucide-icon') ?? '');
    }
    expect(icons.size).toBe(4);
    expect(icons.has('')).toBe(false);
  });
});

describe('jauge', () => {
  it('rôle meter nommé, valeur dite en toutes lettres et affichée', () => {
    const html = renderToStaticMarkup(<Meter label="Aujourd'hui" name="Analyses IA, aujourd'hui" value={3} max={20} valueText="17 sur 20 restantes">Remise à zéro le 5 décembre 2026 à 00:00.</Meter>);
    const meter = /<div role="meter"[^>]*>/.exec(html)![0];
    expect(meter).toContain('aria-label="Analyses IA, aujourd&#x27;hui"');
    expect(meter).toContain('aria-valuemin="0"');
    expect(meter).toContain('aria-valuemax="20"');
    expect(meter).toContain('aria-valuenow="3"');
    expect(meter).toContain('aria-valuetext="17 sur 20 restantes"');
    expect(html).toContain('>17 sur 20 restantes<');
    expect(html).toContain('width:15%');
    expect(html).toContain('Remise à zéro le 5 décembre 2026 à 00:00.');
  });

  it('sans nom propre, la jauge est nommée par son libellé ; valeurs bornées, limite nulle sans division', () => {
    const html = renderToStaticMarkup(<Meter label="Ce mois-ci" value={250} max={200} valueText="0 sur 200 restantes" spent />);
    expect(html).toMatch(/aria-labelledby="[^"]+"/);
    expect(html).toContain('aria-valuenow="200"');
    expect(html).toContain('width:100%');
    expect(renderToStaticMarkup(<Meter label="x" value={0} max={0} valueText="–" />)).toContain('width:0%');
  });
});
