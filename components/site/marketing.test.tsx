/**
 * Pages publiques, phase 5D-R (« Evidence Assembly Room ») : intégrité des exemples, du récit et du mouvement.
 *
 * - Les exemples sont fictifs et le disent, avec les libellés de l'application (jamais un libellé inventé).
 * - Le balisage rendu par le serveur est l'état final complet : le mouvement n'est qu'une couche CSS ajoutée sous
 *   `prefers-reduced-motion: no-preference`, jamais une condition pour lire un contenu, un chiffre ou un appel.
 * - Le terrain n'apparaît que comme support de données (aperçu du réseau de passes).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { metricLabel, styleLabel } from '../../utils/labels';
import { RATING_BANDS, RATING_LABELS, UNMEASURED_DIMENSIONS, ratingForPercentile } from '../../utils/observationGrid';
import { reliabilityLevel } from '../../utils/reliability';
import type { CriterionRating } from '../../types/scoutReport';
import { pendingFeatures } from '../../server/entitlements/plans';
import { renderSitePage } from '../../server/site/render';
import { frenchSpacing } from '../../server/site/typography';
import { SITE_ROUTES } from './routes';
import { FEATURE_BLOCKS, FEATURE_STAGES } from './pages';
import { faqCountText, faqMatches, normalizeText } from './faqFilter';
import {
  COMPARISON_CANDIDATES, COMPARISON_ROWS, EXAMPLE_LABELS, FICTIONAL_PROFILE, NETWORK_EXAMPLE, RELIABILITY_EXAMPLE, REPORT_EXAMPLE,
  SCOUT_OBSERVATION, SIGNAL_EXAMPLE, SIMILARITY_EXAMPLE, TABLE_EXAMPLE, TEAM_STYLE_EXAMPLE, WATCHLIST_EXAMPLE,
} from './synthetic';
import type { ExampleMetric } from './synthetic';
import { PROOF_ROWS } from './sections';
import { MARK_Y, STRIP_H, TIER_LEGEND, ofName } from './home';
import { PERCENTILE_TIERS, TIER_ORDER } from '../../theme/percentile';
import type { SiteContext } from './context';
import { LOGO_WORDMARK } from '../brand/logo.generated';

const ctx: SiteContext = { contactEmail: null, signUpOpen: false, withheld: pendingFeatures([]) };
const page = (p: string) => renderSitePage(SITE_ROUTES.find(r => r.path === p)!, ctx);
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const home = page('/');
/** Fragment de `html` qui commence au repère `from` et s'arrête avant le premier `to` qui suit */
const between = (html: string, from: string, to: string) => {
  const i = html.indexOf(from);
  if (i < 0) throw new Error(`repère absent : ${from}`);
  return html.slice(i, html.indexOf(to, i));
};
/** Élément complet qui s'ouvre à `start` (balises du même nom équilibrées) */
const elementAt = (html: string, start: number, tag: string) => {
  const re = new RegExp(`<${tag}\\b|</${tag}>`, 'g');
  re.lastIndex = start;
  let depth = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    depth += m[0].startsWith('</') ? -1 : 1;
    if (depth === 0) return html.slice(start, m.index + m[0].length);
  }
  throw new Error(`élément ${tag} non fermé`);
};

describe('exemples fictifs', () => {
  it('similarité : écarts identiques au tableau de comparaison, score possible (100 − écart moyen)', () => {
    const s = SIMILARITY_EXAMPLE;
    const gaps = new Map<string, number>(COMPARISON_ROWS.map(r => [EXAMPLE_LABELS[r.metric], Math.abs(r.values.A! - r.values.B!)]));
    [...s.closest, ...s.furthest].forEach(c => expect(gaps.get(c.label), c.label).toBe(c.gap));
    // Les autres métriques comparables ont un écart compris entre le plus grand des proches et le plus petit des éloignés
    const known = [...gaps.values()].reduce((a, b) => a + b, 0), rest = s.comparable - gaps.size;
    const lo = Math.max(...s.closest.map(c => c.gap)), hi = Math.min(...s.furthest.map(c => c.gap));
    expect(s.comparable).toBeGreaterThanOrEqual(8);
    expect(s.comparable).toBeLessThanOrEqual(s.components);
    expect(s.score).toBeLessThanOrEqual(100 - (known + rest * lo) / s.comparable);
    expect(s.score).toBeGreaterThanOrEqual(100 - (known + rest * hi) / s.comparable);
  });

  it('réseau de passes : chaque liaison dessinée figure dans la liste, sans sens, en passes par match', () => {
    const net = between(home, 'id="apercu-reseau"', '</figure>');
    const rows = [...net.matchAll(/<th scope="row">(\d+) et (\d+)<\/th>/g)];
    expect(net.match(/class="site-net-link"/g)?.length).toBe(NETWORK_EXAMPLE.links.length);
    expect(rows.map(m => `${m[1]}-${m[2]}`)).toEqual(NETWORK_EXAMPLE.links.map(l => `${l.from}-${l.to}`));
    expect(net).toContain('Passes par match');
    expect(text(net)).not.toMatch(/\d vers \d/);
    expect(net.match(/class="site-net-num"/g)?.length).toBe(NETWORK_EXAMPLE.nodes.length);
    // Légende de l'épaisseur : extrêmes dessinés, en passes par match, comme networkLegend dans l'application
    const passes = NETWORK_EXAMPLE.links.map(l => l.passes);
    const d1 = (v: number) => v.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    expect(text(net)).toContain(`Trait : de ${d1(Math.min(...passes))} à ${d1(Math.max(...passes))} passes par match entre deux joueurs`);
  });

  it('visualisations : chacune dit sa saison et sa population (dossier, preuve, salle, entonnoir, réseau de passes)', () => {
    const season = `aison ${FICTIONAL_PROFILE.season}`;
    const figures: [string, RegExp][] = [
      ['class="site-dossier"', new RegExp(`${FICTIONAL_PROFILE.population} ${FICTIONAL_PROFILE.populationLabel}`)],
      ['id="preuve-titre"', new RegExp(`${FICTIONAL_PROFILE.population} ${FICTIONAL_PROFILE.populationLabel}`)],
      ['class="site-room"', new RegExp(FICTIONAL_PROFILE.populationLabel)],
      ['id="seq-filtrage"', /\d joueurs/],
      ['id="apercu-reseau"', new RegExp(`${NETWORK_EXAMPLE.matches} matchs`)],
    ];
    for (const [marker, population] of figures) {
      const fig = text(between(home, marker, '</figure>'));
      expect(fig, marker).toContain(season);
      expect(fig, marker).toMatch(population);
    }
  });

  it('gouvernance : les données viennent de fournisseurs tiers, pas d\'une seule source', () => {
    const gov = text(between(home, 'class="site-gov"', '</dl>'));
    expect(gov).toContain('fournisseurs tiers');
    expect(gov).not.toMatch(/Une source nommée/);
  });

  it('chaque libellé de métrique est celui de l\'application', () => {
    for (const [key, label] of Object.entries(EXAMPLE_LABELS)) expect(label, key).toBe(metricLabel(key));
  });

  it('observation, fiabilité, style et rapport : définitions de l\'application, valeurs lues dans synthetic.ts', () => {
    const unmeasured = UNMEASURED_DIMENSIONS.map(d => d.label);
    // Grille d'observation : dimension non mesurée et libellé de la note
    expect(unmeasured).toContain(SCOUT_OBSERVATION.dimension);
    expect(SCOUT_OBSERVATION.ratingLabel).toBe(RATING_LABELS[SCOUT_OBSERVATION.rating as CriterionRating].toLowerCase());
    // Fiabilité : niveau selon les seuils de l'application ; la première est celle de la chaîne du signal
    RELIABILITY_EXAMPLE.forEach(r => expect(r.level, r.metric).toBe(reliabilityLevel(r.share / 100)));
    expect(RELIABILITY_EXAMPLE[0].share).toBe(SIGNAL_EXAMPLE.reliability);
    // Style : une clé de style du pipeline, que l'application sait nommer
    expect(styleLabel(TEAM_STYLE_EXAMPLE)).not.toBe(TEAM_STYLE_EXAMPLE);
    // Rapport : bande de la grille d'observation pour un critère mesuré ; une dimension non mesurée n'a pas de percentile
    REPORT_EXAMPLE.forEach(r => {
      if (r.criterion in EXAMPLE_LABELS) {
        const pct = FICTIONAL_PROFILE.percentiles[r.criterion as ExampleMetric];
        expect(pct, r.criterion).not.toBeNull();
        const [lo, hi] = RATING_BANDS[ratingForPercentile(pct!)];
        expect(r.band, r.criterion).toBe(`${lo}-${hi}`);
      } else {
        expect(unmeasured).toContain(r.criterion);
        expect(r.band).toBeNull();
      }
    });
    // Aucune note, aucun percentile ni aucune part écrits en dur dans l'accueil : tout vient de synthetic.ts
    const src = readFileSync(path.resolve(__dirname, 'home.tsx'), 'utf8');
    expect(src).not.toMatch(/\b\d sur 5\b|\bP[1-9]\d{0,2}\b|\b\d{1,3} % ·/);
  });

  it('noms : un seul joueur fictif nommé, les autres sont des « Candidat X »', () => {
    const names = [
      FICTIONAL_PROFILE.name,
      ...COMPARISON_CANDIDATES.map(c => c.name),
      ...TABLE_EXAMPLE.map(r => r.name),
      ...WATCHLIST_EXAMPLE.map(r => r.name),
    ];
    names.forEach(n => expect(n === FICTIONAL_PROFILE.name || /^Candidat [A-Z]$/.test(n), n).toBe(true));
  });

  it('chaque figure de l\'accueil dit qu\'elle est fictive ou un exemple', () => {
    const figures = [...home.matchAll(/<figure\b[\s\S]*?<\/figure>/g)].map(m => m[0]);
    expect(figures.length).toBeGreaterThanOrEqual(10);
    figures.forEach(f => expect(text(f), f.slice(0, 120)).toMatch(/fictif|fictive|exemple/i));
  });

  it('valeur absente : « N/D » ou « – », jamais zéro, dans le dossier, la preuve, la salle et la Base joueurs', () => {
    expect(FICTIONAL_PROFILE.percentiles['Accurate long passes, %']).toBeNull();
    // Dossier : chaque tuile absente, isolée, dit N/D et ne porte aucun percentile
    const tiles = [...home.matchAll(/<li[^>]*class="site-tile"[^>]*>[\s\S]*?<\/li>/g)].map(m => m[0]);
    const missingTiles = tiles.filter(t => t.includes('data-missing="true"'));
    expect(missingTiles.length).toBeGreaterThan(0);
    missingTiles.forEach(t => {
      expect(text(t)).toContain('N/D');
      expect(text(t)).not.toMatch(/\bP\d+\b/);
    });
    // Preuve : une barre N/D, en encre tertiaire, par ligne absente
    const proofs = home.match(/class="site-proof-table"/g)?.length ?? 0;
    const proofNulls = PROOF_ROWS.filter(r => FICTIONAL_PROFILE.percentiles[r.metric] === null).length;
    expect(proofNulls).toBeGreaterThan(0);
    expect(home.match(/site-pbar-value-missing/g)?.length).toBe(proofs * proofNulls);
    // Base joueurs : la cellule absente s'écrit « – » (donnée absente), comme dans l'application ; aucun percentile
    const base = between(home, 'id="apercu-base"', '</figure>');
    expect(base.match(/class="site-nd"/g)?.length).toBe(TABLE_EXAMPLE.filter(r => r.value === null).length);
    expect(text(base)).toContain('donnée absente');
    expect(text(base)).not.toMatch(/\bP\d+\b/);
    const room = home.slice(home.indexOf('class="site-room"'), home.indexOf('</figure>', home.indexOf('class="site-room"')));
    const missing = COMPARISON_ROWS.flatMap(r => Object.values(r.values)).filter(v => v === null).length;
    expect(missing).toBeGreaterThan(0);
    expect(room.match(/site-nd/g)?.length).toBe(missing);
    expect(text(room)).not.toMatch(/\bP0\b/);
    // Salle : le lecteur d'écran entend aussi « donnée absente » dans la cellule (la légende masque son « N/D »)
    const roomCells = [...room.matchAll(/<td class="site-num"><span class="site-nd">[\s\S]*?<\/td>/g)].map(m => m[0]);
    expect(roomCells.length).toBe(missing);
    roomCells.forEach(c => expect(text(c)).toContain('(donnée absente)'));
  });

  it('aucune page ne promet qu\'une valeur absente n\'est « jamais zéro » : la fiche joueur de l\'application ne le garantit pas', () => {
    for (const r of SITE_ROUTES) expect(text(page(r.path)), r.path).not.toMatch(/jamais (?:remplacée par )?zéro/i);
  });

  it('salle de comparaison : un tableau de données lisible sans le graphique ; graphique masqué aux lecteurs d\'écran', () => {
    const room = home.slice(home.indexOf('class="site-room"'), home.indexOf('</figure>', home.indexOf('class="site-room"')));
    expect(room).toContain('<table');
    COMPARISON_ROWS.forEach(r => expect(text(room)).toContain(EXAMPLE_LABELS[r.metric]));
    expect([...room.matchAll(/<td class="site-room-strip"[^>]*>/g)].every(m => m[0].includes('aria-hidden="true"'))).toBe(true);
    // La colonne du graphique est masquée en entier : en-tête compris, aucune colonne annoncée sans données
    expect(room).toMatch(/<th class="site-room-strip-h" aria-hidden="true">/);
    expect(text(room)).not.toContain('Graphique');
    expect(text(room)).toMatch(/sélectionné/);
  });

  it('une seule pièce sélectionnée (contour cuivre) dans le dossier d\'accueil', () => {
    const dossier = home.slice(home.indexOf('class="site-dossier"'), home.indexOf('</figure>', home.indexOf('class="site-dossier"')));
    expect(dossier.match(/data-selected/g)?.length).toBe(1);
  });
});

describe('récit et état final', () => {
  it('séquence : cinq étapes dans l\'ordre besoin, filtrage, comparaison, contexte, rapport, chacune avec sa pièce', () => {
    const narr = home.slice(home.indexOf('class="site-narr"'), home.indexOf('</section>', home.indexOf('class="site-narr"')));
    const titles = [...narr.matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>/g)].map(m => text(m[1]).trim().split(' :')[0]);
    expect(titles).toEqual(['Besoin', 'Filtrage', 'Comparaison', 'Contexte', 'Rapport']);
    expect(narr.match(/class="site-narr-fig"/g)?.length).toBe(5);
    [1, 2, 3, 4, 5].forEach(i => expect(text(narr)).toContain(`Pièce ${i} sur 5`));
  });

  it('aucun contenu caché derrière le mouvement : ni attribut hidden, ni style d\'opacité dans les zones animées', () => {
    const zones = [...home.matchAll(/<(\w+)[^>]*data-motion="[^"]+"[^>]*>/g)];
    expect(zones.length).toBeGreaterThanOrEqual(3);
    expect(home).not.toMatch(/style="[^"]*opacity/);
    const motionHtml = zones.map(z => elementAt(home, z.index!, z[1]));
    motionHtml.forEach(h => expect(h).not.toMatch(/\shidden(=|\s|>)/));
    // La séquence est couverte en entier, jusqu'à sa dernière étape
    expect(text(motionHtml.find(h => h.includes('data-motion="narrative"'))!)).toContain('Pièce 5 sur 5');
  });

  it('appels à l\'action : les mêmes liens qu\'avant (offres, connexion), en tête et en fin de page', () => {
    expect(home.match(/href="\/pricing"[^>]*class="site-cta site-cta-primary/g)?.length ?? home.match(/class="site-cta site-cta-primary[^"]*"[^>]*href="\/pricing"/g)?.length).toBe(2);
    const hero = home.slice(home.indexOf('id="accroche"'), home.indexOf('id="signal-titre"'));
    const final = home.slice(home.indexOf('id="fin-titre"'));
    [hero, final].forEach(part => {
      expect(part).toContain('href="/pricing"');
      expect(part).toContain('href="/login"');
    });
  });

  it('terrain : seulement comme support de données, dans l\'aperçu du réseau de passes', () => {
    for (const r of SITE_ROUTES) {
      const html = renderSitePage(r, ctx);
      const pitches = html.match(/class="site-pitch"/g)?.length ?? 0;
      expect(pitches, r.path).toBe(r.path === '/' ? 1 : 0);
    }
    const preview = home.slice(home.indexOf('id="apercu-reseau"'));
    expect(preview.indexOf('class="site-pitch"')).toBeGreaterThan(0);
    expect(preview).toMatch(/Sens d(?:'|&#x27;)attaque/);
  });
});

describe('feuille de style du site', () => {
  const css = readFileSync(path.resolve(__dirname, '../../styles/site.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  /** Corps du bloc @media qui commence à `start` (accolades équilibrées) */
  const blockAt = (start: number) => {
    let depth = 0;
    for (let i = css.indexOf('{', start); i < css.length; i++) {
      if (css[i] === '{') depth++;
      if (css[i] === '}' && --depth === 0) return [start, i + 1] as const;
    }
    throw new Error('bloc non fermé');
  };

  it('numéros du réseau jamais masqués ; repères de note en filet neutre ; N/D en encre tertiaire ; marqueurs non étirés', () => {
    expect(css).not.toMatch(/\.site-net-num\s*\{[^}]*display:\s*none/);
    expect(css).not.toMatch(/\.site-annot-mark\s*\{[^}]*--ts-color-(selected|accent)/);
    expect(css).toMatch(/\.site-pbar-value-missing\s*\{[^}]*--ts-color-text-tertiary/);
    expect(css).not.toMatch(/\.site-room-strip svg\s*\{[^}]*max-height/);
  });

  it('réseau de passes : liaisons et pastilles à 3:1 au moins sur le fond de l\'aperçu, thèmes sombre et clair', () => {
    const tokens = readFileSync(path.resolve(__dirname, '../../brand/tokens/build/tessera.css'), 'utf8');
    const theme = (sel: string) => tokens.slice(tokens.indexOf(sel), tokens.indexOf('}', tokens.indexOf(sel)));
    const varOf = (selector: string, prop: string) => css.match(new RegExp(`${selector}\\s*\\{[^}]*${prop}:\\s*var\\((--ts-[\\w-]+)\\)`))?.[1];
    const lum = (hex: string) => {
      const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
    const bg = varOf('\\.site-viewport', 'background');
    const marks = [varOf('\\.site-net-link', 'stroke'), varOf('\\.site-net-node', 'stroke')];
    expect(bg).toBeDefined();
    for (const sel of ['.ts-theme-dark, :root {', '.ts-theme-light, :root[data-theme="light"] {']) {
      const block = theme(sel);
      const hex = (name: string) => block.match(new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`))![1];
      marks.forEach(m => expect(ratio(hex(m!), hex(bg!)), `${m} ${sel}`).toBeGreaterThanOrEqual(3));
    }
  });

  it('rendu différé : sections de l\'accueil et étapes en content-visibility auto, sans rien que le confinement couperait', () => {
    // Quatre blocs, à l'écran seulement (à l'impression, une section confinée forme un contexte d'empilement et le pied
    // de page passait avant la fin de la page dans le texte du PDF)
    const auto = [...css.matchAll(/([^{}]+)\{[^{}]*content-visibility:\s*auto/g)];
    const selectors = auto.flatMap(m => m[1].trim().split(/,\s*/));
    expect(selectors).toEqual(['.site-hero-home ~ .site-section', '.site-narr-step', '.site-stage:nth-child(n+2)', '.site-features-list ~ .site-section']);
    const screen = [...css.matchAll(/@media screen\b[^{]*\{/g)].map(m => [m[0], ...blockAt(m.index!)] as const);
    auto.forEach(m => expect(screen.some(([, a, b]) => m.index! > a && m.index! < b), m[1].trim()).toBe(true));
    expect(css).toMatch(/@media screen \{ \.site-hero-home ~ \.site-section \{ content-visibility: auto; contain-intrinsic-size: auto 900px; \} \}/);
    // Ailleurs, seulement /features sous 1 024 px (près de quatre écrans à 390 × 844 : LCP −6,8 % sous CPU ×4 sur
    // mobile) ; les autres pages courtes tiennent dans la marge de proximité, le rendu différé n'y ajouterait qu'une passe
    const features = screen.find(([q]) => q.includes('max-width'))!;
    expect(features[0]).toBe('@media screen and (max-width: 1023.98px) {');
    expect(css.slice(features[1], features[2])).toMatch(/\.site-stage:nth-child\(n\+2\), \.site-features-list ~ \.site-section \{ content-visibility: auto; contain-intrinsic-size: auto 640px; \}/);
    // Pour le premier affichage seulement. Un bloc sauté est retiré par Chromium de l'arbre d'accessibilité : site.ts les
    // met en page un par image après le chargement, tous et tout de suite quand le navigateur restaure une position, avec
    // les mêmes sélecteurs que la feuille ; sans script, rien n'est différé
    const script = readFileSync(path.resolve(__dirname, '../../site.ts'), 'utf8');
    expect(script.match(/const DEFERRED_BLOCKS = '([^']+)'/)![1].split(', ')).toEqual(selectors);
    expect(script).toMatch(/const show = \(block: HTMLElement\) => \{ block\.style\.contentVisibility = 'visible'; \};/);
    expect(script).toMatch(/if \(navigation\?\.type === 'reload' \|\| navigation\?\.type === 'back_forward'\) deferred\.forEach\(show\);/);
    expect(script).toMatch(/const next = \(\) => \{ const block = queue\.shift\(\); if \(block\) \{ show\(block\); requestAnimationFrame\(next\); \} \};\s*requestAnimationFrame\(\(\) => requestAnimationFrame\(next\)\);/);
    expect(script).toMatch(/else window\.addEventListener\('load', showOneByOne, \{ once: true \}\);/);
    // Bascule de thème : au pointeur seulement (detail > 0), blocs remis en rendu différé puis en page un par image ; au
    // clavier ou par une aide technique (detail 0), changement de thème seul, l'arbre d'accessibilité reste complet
    expect(script).toMatch(/if \(event\.detail > 0 && deferred\.length\) \{ deferred\.forEach\(block => \{ block\.style\.contentVisibility = ''; \}\); toggleTheme\(\); showOneByOne\(\); \}\s*else toggleTheme\(\);/);
    expect(script.match(/toggleTheme\(\)/g)).toHaveLength(2);
    const noScript = css.match(/([^{}]+)\{\s*content-visibility:\s*visible;\s*\}/)![1].split(',').map(x => x.trim());
    expect(noScript).toEqual([':root:not([data-theme]) .site-section', ':root:not([data-theme]) .site-narr-step', ':root:not([data-theme]) .site-stage']);
    for (const r of SITE_ROUTES) {
      const html = renderSitePage(r, ctx);
      expect(html.includes('site-hero-home'), r.path).toBe(r.path === '/');
      // Classe exacte (site-stage, pas site-stages ni site-stage-label) et liste des fonctions : sur /features seulement
      expect(/class="[^"]*\bsite-stage\b(?!-)/.test(html), r.path).toBe(r.path === '/features');
      expect(html.includes('site-features-list'), r.path).toBe(r.path === '/features');
    }
    // « Méthode » suit directement la liste des fonctions (sinon le sélecteur ~ ne vise plus rien)
    expect(page('/features')).toMatch(/<section class="site-section site-features-list"[^>]*>[\s\S]*?<\/section><section class="site-section[^"]*" aria-labelledby="methode-titre"/);
    // Rien de focalisable dans les étapes différées. « Méthode » contient deux liens : leur contour de focus (2 px, décalé
    // de 2 px) reste dans la marge intérieure de .site-wrap (au moins 16 px), le confinement de peinture ne le coupe pas
    // (contrôlé aussi dans le navigateur, scripts/site_quality.mjs)
    expect(between(page('/features'), '<ol class="site-stages">', '</ol>')).not.toMatch(/<(a|button|input|select|textarea)\b|tabindex=/);
    expect(between(page('/features'), 'aria-labelledby="methode-titre"', '</section>')).toMatch(/^aria-labelledby="methode-titre"><div class="site-wrap[ "]/);
    const focusRing = readFileSync(path.resolve(__dirname, '../../styles/index.css'), 'utf8').match(/:focus-visible \{ outline: (\d+)px solid [^;]+; outline-offset: (\d+)px; \}/)!;
    const marginMin = Number(readFileSync(path.resolve(__dirname, '../../brand/tokens/build/tessera.css'), 'utf8').match(/--ts-layout-margin-min:\s*(\d+)px/)![1]);
    expect(Number(focusRing[1]) + Number(focusRing[2])).toBeLessThan(marginMin);
    expect(css).toMatch(/\.site-wrap \{[^}]*padding-inline: max\(5vw, var\(--ts-layout-margin-min\)\)/);
    expect(css).toMatch(/\.site-narr-step\s*\{[^}]*content-visibility:\s*auto;[^}]*contain-intrinsic-size:\s*auto \d+px/);
    // L'entrée d'une pièce reste dans la marge intérieure de son étape
    const far = Number(css.match(/--site-motion-offset-far:\s*(\d+)px/)![1]);
    const pad = Number(css.match(/\.site-narr-step\s*\{[^}]*padding-block:\s*(\d+)px/)![1]);
    expect(far).toBeLessThan(pad);
    // Ni compteur ni élément fixe dans les sections (le lien d'évitement est hors de main)
    expect(css).not.toMatch(/counter-(reset|increment)/);
    expect([...css.matchAll(/([^{}]+)\{[^}]*position:\s*fixed/g)].map(m => m[1].trim())).toEqual(['.site-skip']);
  });

  it('mouvement réduit : aucune transition sur les pages publiques (la règle globale ne fait que les raccourcir)', () => {
    const reduce = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\)/g)].map(m => css.slice(...blockAt(m.index!)));
    expect(reduce.some(b => /:root, body, \.site, \.site \*, \.site \*::before, \.site \*::after\s*\{\s*transition-property:\s*none !important/.test(b))).toBe(true);
  });

  it('bascule de thème : visible dès le premier rendu avec script (aucun décalage de l\'en-tête), masquée sans script', () => {
    for (const r of SITE_ROUTES) {
      const button = renderSitePage(r, ctx).match(/<button[^>]*data-theme-toggle[^>]*>/)?.[0];
      expect(button, r.path).toBeDefined();
      expect(button, r.path).not.toMatch(/\shidden[\s=>]/);
    }
    // theme/boot.js, script bloquant, pose toujours data-theme avant le premier rendu
    expect(readFileSync(path.resolve(__dirname, '../../theme/boot.js'), 'utf8')).toMatch(/setAttribute\('data-theme', theme\)/);
    expect(css).toMatch(/:root:not\(\[data-theme\]\) \[data-theme-toggle\][^{]*\{\s*display:\s*none/);
  });

  it('toute animation est déclarée sous prefers-reduced-motion: no-preference ; les timelines sous @supports', () => {
    const gated = [...css.matchAll(/@media \(prefers-reduced-motion: no-preference\)/g)].map(m => blockAt(m.index!));
    expect(gated.length).toBeGreaterThan(0);
    const inGated = (i: number) => gated.some(([a, b]) => i > a && i < b);
    const decls = [...css.matchAll(/(?:^|[;{\s])(animation(?:-[a-z]+)?|view-timeline(?:-[a-z]+)?|scroll-timeline(?:-[a-z]+)?)\s*:/gm)];
    expect(decls.length).toBeGreaterThan(0);
    decls.forEach(m => expect(inGated(m.index!), `${m[1]} hors du bloc gardé`).toBe(true));
    const supports = [...css.matchAll(/@supports \(animation-timeline: view\(\)\)/g)].map(m => blockAt(m.index!));
    [...css.matchAll(/animation-timeline\s*:/g)].forEach(m => expect(supports.some(([a, b]) => m.index! > a && m.index! < b)).toBe(true));
    // Contrat de primitives.tsx : le mouvement ne s'applique que dans une zone data-motion (assemble ou narrative)
    const selectorOf = (i: number) => {
      const open = css.lastIndexOf('{', i);
      return css.slice(Math.max(css.lastIndexOf('}', open - 1), css.lastIndexOf('{', open - 1)) + 1, open).trim();
    };
    const moving = [...decls, ...css.matchAll(/position:\s*sticky/g)];
    moving.forEach(m => expect(selectorOf(m.index!), m[0]).toMatch(/\[data-motion="(?:assemble|narrative)"\]/));
  });

  it('images clés : transform seulement (jamais l\'opacité, la taille ou la position)', () => {
    const frames = [...css.matchAll(/@keyframes [\w-]+/g)].map(m => css.slice(...blockAt(m.index!)));
    expect(frames.length).toBeGreaterThan(0);
    frames.forEach(f => {
      const props = [...f.matchAll(/([a-z-]+)\s*:/g)].map(m => m[1]);
      props.forEach(p => expect(['transform', 'translate', 'scale'], f.slice(0, 40)).toContain(p));
    });
  });

  it('aucune couleur écrite : seulement des variables de la marque', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/rgba?\(\s*\d/);
    expect(css).not.toMatch(/hsla?\(/);
  });
});

describe('polices', () => {
  it('aucun glyphe hors du sous-ensemble Latin-1 des polices : pas de fichier de police chargé en plus, ni de texte recomposé', () => {
    const fonts = readFileSync(path.resolve(__dirname, '../../styles/fonts.css'), 'utf8');
    const block = fonts.split('@font-face').find(b => /Latin1\.woff2/.test(b) && /unicode-range/.test(b))!;
    const ranges = block.match(/unicode-range:\s*([^;]+);/)![1].split(',').map(r => {
      const [a, b] = r.trim().replace(/^U\+/, '').split('-');
      return [parseInt(a, 16), parseInt(b ?? a, 16)] as const;
    });
    const inLatin1 = (c: string) => c.charCodeAt(0) < 0x20 || ranges.some(([a, b]) => c.charCodeAt(0) >= a && c.charCodeAt(0) <= b);
    for (const r of SITE_ROUTES) {
      const html = renderSitePage(r, { ...ctx, contactEmail: 'contact@exemple.test' });
      const body = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '');
      const outside = [...new Set([...text(body)].filter(c => !inLatin1(c)))].map(c => `U+${c.charCodeAt(0).toString(16).toUpperCase()}`);
      expect(outside, r.path).toEqual([]);
    }
  });
});

describe('page Fonctionnalités', () => {
  it('chaque bloc de fonction figure une fois et une seule dans les étapes', () => {
    const staged = FEATURE_STAGES.flatMap(s => s.features);
    expect([...staged].sort()).toEqual(FEATURE_BLOCKS.map(b => b.feature).sort());
    expect(new Set(staged).size).toBe(staged.length);
  });
});

describe('recherche dans la FAQ', () => {
  it('sans accents, sans casse, guillemets et apostrophes neutres', () => {
    expect(normalizeText('  D’où   viennent « les » DONNÉES ? ')).toBe('d ou viennent les donnees ?');
  });

  it('tous les mots doivent figurer ; une recherche vide garde tout', () => {
    expect(faqMatches('Que se passe-t-il quand une valeur manque ?', 'VALEUR manque')).toBe(true);
    expect(faqMatches('Que se passe-t-il quand une valeur manque ?', 'valeur prix')).toBe(false);
    expect(faqMatches('Combien coûte l\'offre Pro ?', 'coute')).toBe(true);
    expect(faqMatches('Quoi que ce soit', '   ')).toBe(true);
  });

  it('décompte : vide sans recherche, accordé en nombre', () => {
    expect(faqCountText(8, 8, '')).toBe('');
    expect(faqCountText(1, 8, 'x')).toBe('1 question sur 8');
    expect(faqCountText(0, 8, 'x')).toBe('0 question sur 8');
    expect(faqCountText(3, 8, 'x')).toBe('3 questions sur 8');
  });

  it('page Démarrer : champ masqué tant que le script ne l\'a pas révélé, lié à son décompte', () => {
    const help = page('/help');
    expect(help).toMatch(/<div[^>]*data-faq-search[^>]*hidden/);
    expect(help).toMatch(/<label[^>]*for="faq-recherche"/);
    expect(help).toMatch(/id="faq-recherche"[^>]*aria-describedby="faq-compte"|aria-describedby="faq-compte"[^>]*id="faq-recherche"/);
    expect(help).toMatch(/id="faq-compte"[^>]*role="status"|role="status"[^>]*id="faq-compte"/);
  });
});

describe('logo', () => {
  it("le pied de page reprend le logo de l'en-tête par <use>, sans répéter ses tracés", () => {
    for (const r of SITE_ROUTES) {
      const html = renderSitePage(r, ctx);
      expect(html.match(/data-logo="horizontal"/g), r.path).toHaveLength(4);
      for (const id of ['site-logo-on-dark', 'site-logo-on-light']) {
        expect(html.match(new RegExp(`id="${id}"`, 'g')), r.path).toHaveLength(1);
        expect(html, r.path).toContain(`<use href="#${id}"`);
      }
      // Tracé du mot-symbole : une fois par encre, dans l'en-tête seulement
      expect(html.split(LOGO_WORDMARK.d).length - 1, r.path).toBe(2);
      expect(html.match(/role="img" aria-label="Tessera"/g), r.path).toHaveLength(4);
    }
  });
});

describe('seconde relecture visuelle de l\'accueil (phase 5D-R)', () => {
  const css = readFileSync(path.resolve(__dirname, '../../styles/site.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const NB = '\u00a0';
  const homeText = text(home).replace(/&#x27;/g, "'");

  it('élision devant une voyelle : « d\'Élian Torvel », jamais « de Élian »', () => {
    expect(ofName('Élian Torvel')).toBe("d'Élian Torvel");
    expect(ofName('Candidat B')).toBe('de Candidat B');
    expect(homeText).toContain(`d'${FICTIONAL_PROFILE.name}`);
    expect(homeText).not.toContain(`de ${FICTIONAL_PROFILE.name}`);
  });

  it('légende des paliers : tirée de theme/percentile, de 0 à 100 sans trou ni recouvrement, chaque entrée insécable', () => {
    expect(TIER_LEGEND).toHaveLength(TIER_ORDER.length);
    const ranges = TIER_LEGEND.map(t => {
      const m = t.match(/^(\d+) (?:à (\d+)|et (plus|moins)) : (.+)$/)!;
      return m[3] === 'plus' ? [Number(m[1]), 100] : m[3] === 'moins' ? [0, Number(m[1])] : [Number(m[1]), Number(m[2])];
    }).sort((a, b) => a[0] - b[0]);
    expect(ranges[0][0]).toBe(0);
    expect(ranges.at(-1)![1]).toBe(100);
    ranges.slice(1).forEach((r, i) => expect(r[0]).toBe(ranges[i][1] + 1));
    TIER_ORDER.forEach((id, i) => expect(TIER_LEGEND[i].endsWith(PERCENTILE_TIERS[id].label.toLowerCase())).toBe(true));
    TIER_LEGEND.forEach(t => expect(home).toContain(`<span class="site-nobr">${frenchSpacing(t)}</span>`));
  });

  it("marqueurs de la salle : trois rangées séparées d'au moins 2 unités dans la bande, le candidat sélectionné dessiné en dernier", () => {
    // demi-hauteurs, contour compris : carré 3,2 + 0,8 (contour cuivre de 1,6), rond 3,3, triangle 3,8 au-dessus et 3 dessous
    const extent = { square: [4, 4], circle: [3.3, 3.3], triangle: [3.8, 3] } as const;
    const boxes = COMPARISON_CANDIDATES.map(c => [MARK_Y[c.id as keyof typeof MARK_Y] - extent[c.shape][0], MARK_Y[c.id as keyof typeof MARK_Y] + extent[c.shape][1]]).sort((a, b) => a[0] - b[0]);
    expect(boxes[0][0]).toBeGreaterThanOrEqual(0);
    expect(boxes.at(-1)![1]).toBeLessThanOrEqual(STRIP_H);
    // « Passes par 90 » (P82 / P84) : à 0,2 unité d'écart, le carré et le rond se touchaient à l'œil
    boxes.slice(1).forEach((b, i) => expect(b[0] - boxes[i][1]).toBeGreaterThanOrEqual(2));
    expect(home).toContain(`viewBox="0 0 208 ${STRIP_H}"`);
    const strips = [...home.matchAll(/<td class="site-room-strip"[\s\S]*?<\/td>/g)].map(m => m[0]);
    expect(strips.length).toBe(COMPARISON_ROWS.length);
    strips.forEach((s, i) => {
      const marks = [...s.matchAll(/class="site-mk ([^"]+)"/g)].map(m => m[1]);
      if (COMPARISON_ROWS[i].values[COMPARISON_CANDIDATES.find(c => c.selected)!.id] !== null) expect(marks.at(-1)).toContain('site-mk-sel');
    });
  });

  it('pièces du dossier : provenance par data-from, aucun décalage ni largeur écrits dans le style', () => {
    const frags = [...home.matchAll(/<li class="site-frag[^"]*"[^>]*>/g)].map(m => m[0]);
    expect(frags).toHaveLength(4);
    frags.forEach(f => {
      expect(f).toMatch(/data-from="(left|right|up)"/);
      expect(f).not.toMatch(/--fx|--fy|--span/);
    });
    // deux par rangée au plus : une pièce venue de côté ne traverse jamais une voisine
    expect(css).toMatch(/@container \(min-width: 448px\) \{ \.site-frag \{ flex-basis: calc\(50% - 4px\); \} \}/);
    expect(css).not.toMatch(/\.site-frag\s*\{[^}]*min-width/);
  });

  it('troisième vérification : pied de page, coupures des pièces, note de l\'étape 4, axe de la salle, registre', () => {
    // logo centré sur la hauteur d'une cible de 44 px ; écart visible de 20 px entre deux liens, cible toujours de 44 px
    expect(home).toMatch(/<div class="site-footer-brand"><span class="site-ink-dark inline-flex"><svg[^>]*data-logo="horizontal"/);
    expect(css).toMatch(/\.site-footer-brand\s*\{[^}]*min-height: 44px;[^}]*\}/);
    expect(css).toMatch(/\.site-footer-nav ul\s*\{[^}]*column-gap: 12px;[^}]*margin: 0 -4px;/);
    expect(css).toMatch(/\.site-footer-nav a\s*\{[^}]*min-width: 44px; padding-inline: 4px;/);
    // « saison 2025-26 » et « toute conclusion » ne finissent plus seuls une pièce du héros
    expect(css).toMatch(/:is\(\.site-lead, \.site-text, \.site-note, \.site-frag-body\) \{ text-wrap: pretty; \}/);
    // l'étiquette « Pas encore ouvert aux offres » tenait sous un libellé de 318 px, seule en début de ligne
    expect(text(home)).not.toContain('Recrutement, pour projeter');
    const notes = [...home.matchAll(/<div class="site-note site-narr-note">([\s\S]*?)<\/div>/g)].map(m => text(m[1]).trim());
    expect(notes[3]).toBe("Recrutement : Pas encore ouvert aux offres");
    // « C » et la graduation « 0 » se lisaient d'un trait ; graduation et marqueurs restent dans la boîte de contenu
    expect(css).toMatch(/\.site-room-table \.site-room-strip, \.site-room-table \.site-room-strip-h \{ padding-left: 32px; \}/);
    expect(css).toMatch(/\.site-viewport-body > \.site-text \+ \.site-vp-dl \{ margin-top: 8px; \}/);
    expect(css).toMatch(/\.site-ledger-row \{[^}]*align-items: baseline; \}/);
  });

  it('troisième vérification, mobile : séparateur, articles des titres, repère 1, numéros des étapes', () => {
    // « · » écrit entre deux paires d'offre : il restait seul en fin de ligne de 320 à 400 px
    const notes = [...home.matchAll(/<div class="site-note site-narr-note">([\s\S]*?)<\/div>/g)].map(m => text(m[1]).trim());
    expect(notes[2]).toMatch(/^Comparaison : .+ Joueurs similaires : .+$/);
    expect(notes.join(' ')).not.toContain('·');
    expect(css).toMatch(/\.site-narr-note \{ display: flex; flex-wrap: wrap; column-gap: 12px; \}/);
    // un titre équilibré ne finit jamais une ligne sur un article
    for (const g of ['une preuve', 'un dossier', 'le champ', 'une population', 'le prochain']) expect(home).toContain(g.replace(' ', NB));
    // le repère 1 passe à la ligne avec « 2 140 minutes », jamais seul
    expect(home).toMatch(/<span class="site-nobr">[^<]*minutes<span class="site-annot-mark" aria-hidden="true">1<\/span><\/span>/);
    // les étapes n'imitent plus la numérotation des sections (« 02 », puis « 01 | Étape 1 sur 5 »)
    expect(home).toContain(`<p class="site-eyebrow">Étape 1${NB}sur${NB}5</p>`);
    expect(home).not.toMatch(/<span class="site-index">0\d<\/span>Étape/);
    // salle de comparaison de 320 à 335 px : trois colonnes de valeurs égales (A et B 49 px, C 55 px auparavant)
    expect(css).toMatch(/@media \(max-width: 335\.98px\) \{\s*\.site-room-table thead th\.site-num \{ width: 3rem; \}\s*\.site-room-table td, \.site-room-table thead th\.site-num \{ padding-inline: 4px; \}\s*\}/);
  });

  it('palier dans un tableau sans repère : un « 0 » invisible garde la ligne de base de la valeur', () => {
    expect(css).toMatch(/\.site-annot-slot\s*\{\s*visibility: hidden;\s*\}/);
    expect(css).toMatch(/\.site-annot-slot::before\s*\{\s*content: "0";\s*\}/);
  });

  it('dernière vérification : dimensions du terrain et titre de la salle insécables, cellules du fil resserrées à 1 024 px', () => {
    // « 105 × » restait en fin de ligne, « 68 m » passait à la suivante ; « les » et « du » finissaient une ligne du titre
    expect(home).toContain(`105${NB}×${NB}68${NB}m`);
    expect(home).toContain(`parmi les${NB}${FICTIONAL_PROFILE.populationLabel} du${NB}même niveau de${NB}compétition`);
    // « Pièce du dossier » sur deux lignes de 1 024 à 1 072 px : 16 px de marge et 8 px de part et d'autre du filet
    expect(css).toMatch(/@media \(min-width: 1024px\) \{[^}]*\}[^}]*\}\s*\.site-chain-step \{ padding-inline: 16px; \}\s*\.site-chain \.site-index \{ padding-right: 8px; margin-right: 8px; \}/);
  });

  it('espaces insécables : note sur 100, note du scout sur 5 et son libellé, minutes et matchs', () => {
    expect(home).toContain(`${NB}sur${NB}100`);
    expect(home).toMatch(new RegExp(`${SCOUT_OBSERVATION.rating}${NB}sur${NB}5 <span class="site-nobr">\\(`));
    expect(home).toMatch(new RegExp(`\\d${NB}minutes`));
    expect(home).toMatch(new RegExp(`\\d${NB}matchs`));
  });
});
