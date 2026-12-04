/** Liste de suivi : rendu statique du tableau, des cartes et de la page (joueurs, clubs et compétitions fictifs) */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerData } from '../../types';
import { getPlayerSeasonId } from '../../types';
import { addToWatchlist, updateWatchlistNotes, type WatchlistPlayer } from '../../services/storageService';
import { setStorageNamespace } from '../../services/userStorage';
import { parseEntitlements, setEntitlements } from '../../services/entitlements';
import { publicSummary, resolveEntitlements } from '../../server/entitlements/plans';
import Watchlist from '../Watchlist';
import { NoteForm, WatchlistCards, WatchlistTable, type WatchlistRowsProps } from './WatchlistRows';

const row = (o: Record<string, unknown>) => o as unknown as PlayerData;
const ELIAN = row({ Player: 'Élian Marchetti', 'Player ID': 'p-1', Team: 'Club Fictif', 'Team ID': 't-1', Competition: 'FIC', League: 'Ligue Fictive 2026-27', Season: '2026-27', Position: 'ST', Age: 23,
  'Minutes played': 1234, 'Rating pct': 82, 'Market value': 1_800_000, 'Contract expires': '2027-06-30' });
const NOE = row({ Player: 'Noé Valcourt', 'Player ID': 'p-2', Team: 'Union Imaginaire', 'Team ID': 't-2', Competition: 'FIC', League: 'Ligue Fictive 2026-27', Season: '2026-27', Position: 'CB' });
const LONG = row({ Player: 'Maximilien-Alexandre de la Tour du Pin Montauban-Verdière', 'Player ID': 'p-3', Team: 'Association Sportive et Culturelle de la Vallée Imaginaire', 'Team ID': 't-3', Competition: 'FIC', League: 'Ligue Fictive 2026-27', Season: '2026-27', Position: 'CM', Age: 31, 'Minutes played': 0 });
const item = (player: PlayerData, notes = '', tags: string[] = []): WatchlistPlayer => ({ player, addedAt: '2026-12-04T12:00:00.000Z', notes, tags });
const noop = () => {};
const props = (over: Partial<WatchlistRowsProps> = {}): WatchlistRowsProps => ({
  items: [item(ELIAN, 'À revoir en vidéo', ['priorité']), item(NOE), item(LONG)], showMarket: true, reportStatus: () => undefined,
  onOpenPlayer: noop, onRemove: noop, onSaveNotes: noop, onOpenReport: noop, ...over,
});
const NOW = Date.UTC(2026, 11, 4, 12);
const summaryOf = (plan: string, rights: readonly 'transfermarkt'[] = []) => parseEntitlements(JSON.parse(JSON.stringify(
  publicSummary(resolveEntitlements({ owner: false, assignment: { plan, validUntil: null }, now: NOW, rights }), []))));

afterEach(() => { setEntitlements(null); vi.unstubAllGlobals(); setStorageNamespace('__invalide__ !'); });

describe.each([['tableau', WatchlistTable], ['cartes', WatchlistCards]] as const)('Liste de suivi : %s', (_name, View) => {
  it('identité, contexte et chiffres de la ligne enregistrée, au format français', () => {
    const html = renderToStaticMarkup(<View {...props()} />);
    for (const text of ['Élian Marchetti', 'Club Fictif', '26-27', '1 234', 'P82', '1,8 M€', '06/2027', 'À revoir en vidéo', 'priorité', '4 déc. 2026']) expect(html, text).toContain(text);
    expect(html.match(/data-watch-row=/g)).toHaveLength(3);
  });

  it('valeur absente : « – », jamais zéro ; un vrai zéro reste affiché', () => {
    const html = renderToStaticMarkup(<View {...props({ items: [item(NOE)] })} />);
    // Âge, minutes, percentile, valeur et contrat absents de la ligne : cinq tirets, aucun chiffre inventé
    expect(html.match(/–/g)!.length).toBeGreaterThanOrEqual(5);
    expect(html).not.toMatch(/>0</);
    expect(html).not.toContain('P0');
    expect(html).not.toContain('€');
    expect(renderToStaticMarkup(<View {...props({ items: [item(LONG)] })} />)).toMatch(/>0</);
  });

  it('valeur de marché et contrat : absents du rendu pour un compte sans le droit, même si la ligne les contient', () => {
    const html = renderToStaticMarkup(<View {...props({ showMarket: false })} />);
    for (const text of ['Valeur', 'Contrat', '1,8', 'M€', '06/2027']) expect(html, text).not.toContain(text);
    expect(html).toContain('1 234');
  });

  it('chaque action nomme le joueur : fiche, retrait, note, dossier', () => {
    const html = renderToStaticMarkup(<View {...props({ items: [item(ELIAN, 'À revoir en vidéo'), item(NOE)] })} />);
    expect(html).toContain('aria-label="Voir la fiche de Élian Marchetti"');
    expect(html).toContain('aria-label="Retirer Élian Marchetti de la liste de suivi"');
    expect(html).toContain('aria-label="Modifier la note de scouting de Élian Marchetti : À revoir en vidéo"');
    expect(html).toContain('aria-label="Ajouter une note de scouting pour Noé Valcourt"');
    expect(html).toContain('aria-label="Ouvrir un dossier de scouting pour Noé Valcourt"');
    expect(html).not.toMatch(/<button(?![^>]*type="button")/);
  });

  it('dossier de scouting : statut de la ligne s\'il existe, création sinon, rien de cliquable sans navigation', () => {
    const withReport = renderToStaticMarkup(<View {...props({ items: [item(ELIAN), item(NOE)], reportStatus: id => (id === getPlayerSeasonId(ELIAN) ? 'to_observe' : undefined) })} />);
    expect(withReport).toContain('aria-label="Ouvrir le dossier de scouting de Élian Marchetti (à observer)"');
    expect(withReport).toContain('À observer');
    expect(withReport.match(/Ouvrir un dossier de scouting pour/g)).toHaveLength(1);
    const readOnly = renderToStaticMarkup(<View {...props({ items: [item(ELIAN)], onOpenReport: undefined, reportStatus: () => 'finalized' })} />);
    expect(readOnly).toContain('Finalisé');
    expect(readOnly).not.toContain('Ouvrir le dossier');
  });

  it('nom et club très longs : écrits en entier, sur plusieurs lignes, jamais coupés', () => {
    const html = renderToStaticMarkup(<View {...props({ items: [item(LONG)] })} />);
    const nameButton = /<button type="button" data-watch-open="[^"]+"[^>]*class="([^"]*)">Maximilien-Alexandre de la Tour du Pin Montauban-Verdière<\/button>/.exec(html);
    expect(nameButton?.[1]).toMatch(/\bbreak-words\b/);
    expect(nameButton?.[1]).not.toMatch(/\btruncate\b/);
    expect(html).toMatch(/<span class="[^"]*\bbreak-words\b[^"]*">Association Sportive et Culturelle de la Vallée Imaginaire<\/span>/);
    expect(html).not.toMatch(/class="[^"]*\btruncate\b[^"]*"[^>]*>(Maximilien|Association)/);
  });
});

describe('Liste de suivi : structure', () => {
  it('tableau : en-têtes de colonne, colonnes numériques alignées à droite, légende pour les lecteurs d\'écran', () => {
    const html = renderToStaticMarkup(<WatchlistTable {...props()} />);
    expect(html).toContain('<caption class="sr-only">');
    expect(html.match(/<th scope="col"/g)).toHaveLength(11);
    for (const head of ['Âge', 'Valeur', 'Contrat', 'Ajouté le']) expect(html).toMatch(new RegExp(`<th scope="col" class="text-right">${head}`));
    expect(html.match(/<th scope="col"/g)!.length - renderToStaticMarkup(<WatchlistTable {...props({ showMarket: false })} />).match(/<th scope="col"/g)!.length).toBe(2);
  });

  it('cartes : une liste nommée, chaque valeur avec son libellé, poste en toutes lettres', () => {
    const html = renderToStaticMarkup(<WatchlistCards {...props({ items: [item(ELIAN)] })} />);
    expect(html).toContain('aria-label="Joueurs suivis"');
    expect(html.match(/<dt /g)).toHaveLength(6);
    expect(html).toContain('Avant-centre');
    expect(html).toContain('Ajouté le 4 déc. 2026');
  });

  it('note en cours de saisie : champ nommé d\'après le joueur, enregistrer et annuler', () => {
    const html = renderToStaticMarkup(<NoteForm player={ELIAN} notes="Bon jeu dos au but" onSave={noop} onCancel={noop} />);
    expect(html).toMatch(/<label for="([^"]+)" class="sr-only">Note de scouting pour Élian Marchetti<\/label><textarea id="\1"/);
    expect(html).toContain('Bon jeu dos au but</textarea>');
    expect(html).toContain('type="submit"');
    expect(html).toContain('Annuler');
  });
});

describe.each([['tableau', WatchlistTable], ['cartes', WatchlistCards]] as const)('Liste de suivi : saisie d\'une note (%s)', (_name, View) => {
  it('une seule ligne en saisie : son bouton laisse place au champ, les autres lignes gardent leur bouton', () => {
    const html = renderToStaticMarkup(<View {...props({ items: [item(ELIAN, 'À revoir en vidéo'), item(NOE)], defaultEditing: getPlayerSeasonId(ELIAN) })} />);
    expect(html.match(/<textarea/g)).toHaveLength(1);
    expect(html).toContain('Note de scouting pour Élian Marchetti</label>');
    expect(html).not.toContain('Modifier la note de scouting de Élian Marchetti');
    expect(html).toContain('aria-label="Ajouter une note de scouting pour Noé Valcourt"');
    expect(html.match(/data-watch-note=/g)).toHaveLength(1);
  });
});

describe('Liste de suivi : page', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } });
    setStorageNamespace('s-fictif');
  });
  const page = () => renderToStaticMarkup(<Watchlist onSelectPlayer={noop} onOpenReport={noop} onBrowsePlayers={noop} />);

  it('liste vide : explication et accès à la Base joueurs, aucun tableau, exports désactivés', () => {
    const html = page();
    expect(html).toContain('Aucun joueur suivi');
    expect(html).toContain('Ouvrir la Base joueurs');
    expect(html).not.toContain('data-watchlist=');
    expect(html).not.toContain('type="search"');
    expect(html).toMatch(/<button type="button" disabled=""[^>]*>.*?Exporter en CSV/s);
    expect(html).toMatch(/<button type="button" disabled=""[^>]*>.*?Tout vider/s);
  });

  it('liste remplie : effectif, contexte des chiffres, recherche nommée, export nommé, zone d\'état annoncée', () => {
    addToWatchlist(ELIAN); addToWatchlist(NOE); updateWatchlistNotes(NOE, 'Relance propre');
    const html = page();
    expect(html).toContain('2 joueurs suivis, enregistrés dans ce navigateur pour ce compte.');
    expect(html).toContain('le jour de l&#x27;ajout');
    expect(html).toContain('aria-label="Rechercher un joueur ou un club dans la liste de suivi"');
    expect(html).toContain('aria-label="Exporter 2 joueurs suivis en CSV"');
    expect(html).toContain('role="status"');
    expect(html).toContain('Relance propre');
    // Ordre d'ajout conservé
    expect(html.indexOf('Élian Marchetti')).toBeLessThan(html.indexOf('Noé Valcourt'));
    // Fermée, la boîte de confirmation n'est pas dans la page
    expect(html).not.toContain('alertdialog');
  });

  it('offre sans export CSV : mention à la place du bouton ; sans droit sur la valeur de marché : colonnes absentes et motif affiché', () => {
    addToWatchlist(ELIAN);
    setEntitlements(summaryOf('free'));
    const html = page();
    expect(html).not.toContain('Exporter en CSV');
    expect(html).toContain('Export CSV');
    expect(html).toContain('Valeur de marché et contrat : fonction indisponible pour le moment.');
    for (const text of ['1,8', 'M€', '06/2027']) expect(html, text).not.toContain(text);
    expect(html).toContain('Élian Marchetti');
  });

  it('propriétaire (aucune offre) : export proposé, valeur et contrat affichés', () => {
    addToWatchlist(ELIAN);
    const html = page();
    expect(html).toContain('Exporter en CSV');
    expect(html).toContain('1,8 M€');
    expect(html).toContain('06/2027');
    expect(html).not.toContain('fonction indisponible');
  });
});
