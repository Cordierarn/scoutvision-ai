/**
 * Bouton, indicateur de chargement et bascule de thème : états, valeurs sûres par défaut, accessibilité.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Button, ButtonProps, Spinner, buttonClassName } from './Button';
import { ThemeToggle } from './ThemeToggle';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const css = readFileSync(join(__dirname, '../../styles/index.css'), 'utf8');
/** Élément rendu par le bouton, pour lire ses gestionnaires sans navigateur */
const element = (props: ButtonProps) => (Button as unknown as { render(p: ButtonProps, ref: null): React.ReactElement<React.ButtonHTMLAttributes<HTMLButtonElement>> }).render(props, null);

describe('Button', () => {
  it('valeurs par défaut : bouton secondaire de type « button » (jamais un envoi de formulaire par accident)', () => {
    const out = html(<Button>Exporter</Button>);
    expect(out).toBe('<button type="button" class="sv-btn sv-btn-secondary" data-variant="secondary">Exporter</button>');
    expect(html(<Button type="submit" variant="primary">Se connecter</Button>)).toContain('type="submit" class="sv-btn sv-btn-primary"');
  });

  it('variantes et tailles : les classes partagées de styles/index.css, toutes définies', () => {
    for (const variant of ['primary', 'secondary', 'ghost', 'danger'] as const) {
      expect(html(<Button variant={variant}>Action</Button>)).toContain(`class="sv-btn sv-btn-${variant}"`);
      expect(css).toMatch(new RegExp(`\\.sv-btn-${variant} \\{ @apply `));
    }
    expect(html(<Button size="sm" className="w-full">Action</Button>)).toContain('class="sv-btn sv-btn-secondary sv-btn-sm w-full"');
  });

  it('chaque classe de variante est écrite en entier dans le composant : Tailwind ne la retire pas du build', () => {
    // Bogue constaté dans le navigateur : « sv-btn-danger », composée à l'exécution, était absente de la feuille de style
    const source = readFileSync(join(__dirname, 'Button.tsx'), 'utf8');
    for (const variant of ['primary', 'secondary', 'ghost', 'danger']) expect(source, variant).toContain(`'sv-btn-${variant}'`);
    expect(source).toContain("'sv-btn-sm'");
    expect(source).not.toMatch(/`sv-btn-\$\{/);
    expect(buttonClassName()).toBe('sv-btn sv-btn-secondary');
    expect(buttonClassName('primary', 'sm', 'ml-auto')).toBe('sv-btn sv-btn-primary sv-btn-sm ml-auto');
  });

  it('chargement : indicateur, aria-busy et aria-disabled ; le bouton reste focalisable et son libellé lisible', () => {
    const out = html(<Button loading>Générer le rapport</Button>);
    expect(out).toContain('aria-busy="true"');
    expect(out).toContain('aria-disabled="true"');
    expect(out).not.toMatch(/\sdisabled(=""|\s|>)/);
    expect(out).toContain('<span class="sv-spinner " aria-hidden="true"></span>');
    expect(out).toContain('Générer le rapport');
    expect(html(<Button loading loadingLabel="Génération…">Générer le rapport</Button>)).toContain('</span>Génération…</button>');
  });

  it('chargement : l\'activation est ignorée ; hors chargement, le gestionnaire reçoit le clic', () => {
    const onClick = vi.fn(), preventDefault = vi.fn();
    const busy = element({ loading: true, onClick });
    busy.props.onClick!({ preventDefault } as unknown as React.MouseEvent<HTMLButtonElement>);
    expect(onClick).not.toHaveBeenCalled();
    expect(preventDefault).toHaveBeenCalledTimes(1);
    const idle = element({ onClick });
    idle.props.onClick!({ preventDefault } as unknown as React.MouseEvent<HTMLButtonElement>);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('désactivé : attribut natif, sans aria-busy', () => {
    const out = html(<Button disabled>Supprimer</Button>);
    expect(out).toMatch(/<button[^>]*\sdisabled=""/);
    expect(out).not.toContain('aria-busy');
    expect(css).toContain('.sv-btn:disabled { pointer-events: none; }');
  });

  it('icône décorative avant le libellé, remplacée par l\'indicateur pendant le chargement', () => {
    const Icon: React.FC<React.SVGProps<SVGSVGElement>> = props => <svg data-icon="fixture" {...props} />;
    const out = html(<Button icon={Icon}>Ajouter</Button>);
    expect(out).toContain('<svg data-icon="fixture" class="w-4 h-4" aria-hidden="true"></svg>Ajouter');
    expect(html(<Button icon={Icon} size="sm">Ajouter</Button>)).toContain('class="w-3.5 h-3.5"');
    expect(html(<Button icon={Icon} loading>Ajouter</Button>)).not.toContain('data-icon');
  });

  it('les attributs natifs passent (nom accessible d\'un bouton réduit à une icône, aria-pressed)', () => {
    const out = html(<Button aria-label="Retirer de la liste de suivi" aria-pressed title="Retirer" />);
    expect(out).toContain('aria-label="Retirer de la liste de suivi"');
    expect(out).toContain('aria-pressed="true"');
  });
});

describe('Spinner', () => {
  it('décoratif par défaut ; avec un libellé, c\'est un état annoncé', () => {
    expect(html(<Spinner />)).toBe('<span class="sv-spinner " aria-hidden="true"></span>');
    expect(html(<Spinner label="Chargement des joueurs" />)).toBe('<span class="sv-spinner " role="status" aria-label="Chargement des joueurs"></span>');
  });
});

describe('ThemeToggle', () => {
  it('thème sombre affiché : bouton non enfoncé qui propose le thème clair, nom accessible explicite', () => {
    const out = html(<ThemeToggle className="sv-btn sv-btn-ghost" />);
    expect(out).toMatch(/^<button type="button" aria-pressed="false" aria-label="Passer au thème clair" title="Passer au thème clair" class="sv-btn sv-btn-ghost">/);
    expect(out).toContain('<span class="hidden lg:block">Thème clair</span>');
    // L'icône est décorative : le nom vient du bouton
    expect(out).toMatch(/<svg[^>]*aria-hidden="true"/);
  });

  it('sans libellé visible : le nom accessible reste', () => {
    const out = html(<ThemeToggle showLabel={false} />);
    expect(out).not.toContain('<span');
    expect(out).toContain('aria-label="Passer au thème clair"');
  });
});

describe('états sensibles dans la feuille de style', () => {
  it('focus clavier visible partout : contour de 2 px à la couleur de focus des jetons', () => {
    expect(css).toMatch(/:focus-visible \{ outline: 2px solid var\(--ts-color-focus-ring\); outline-offset: 2px; \}/);
    expect(css).not.toMatch(/outline:\s*(none|0)\b/);
  });

  it('mouvement réduit : animations et transitions neutralisées, indicateur de chargement compris', () => {
    const block = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    expect(block).toMatch(/animation-duration: 0\.01ms !important/);
    expect(block).toMatch(/animation-iteration-count: 1 !important/);
    expect(block).toMatch(/transition-duration: 0\.01ms !important/);
  });

  it('champ invalide et champ désactivé ont un état propre', () => {
    expect(css).toMatch(/\.sv-input \{[^}]*aria-\[invalid=true\]:border-neg/);
    expect(css).toMatch(/\.sv-input \{[^}]*disabled:/);
    expect(css).toMatch(/\.sv-select \{[^}]*disabled:/);
  });
});
