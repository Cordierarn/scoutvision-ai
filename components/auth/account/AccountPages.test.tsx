/**
 * Pages de connexion et de compte : rendu de chaque état à partir d'une réponse du serveur donnée.
 * Données fictives ; aucune horloge (les dates viennent des réponses simulées, lues dans un fuseau fixé).
 */
import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import type { ClientEntitlements } from '../../../services/entitlements';
import LoginPage from '../LoginPage';
import type { AccountConfig, AccountMe } from './accountApi';
import { AccountForgot, AccountLogin, accountPageFor, AccountProfile, AccountProfileView, AccountRegister, AccountResetPassword, AccountVerify } from './AccountPages';
import { BillingView } from './BillingSection';
import { type BillingStatus, parseBillingStatus } from './billingView';

const PARIS = 'Europe/Paris';
const text = (html: string) => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, '\'').replace(/&amp;/g, '&').replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim();
const render = (node: React.ReactElement) => renderToStaticMarkup(node);
const count = (html: string, needle: string | RegExp) => html.split(needle).length - 1;

const OPEN: AccountConfig = { mode: 'supabase', signupOpen: true, passwordMinLength: 12 };
const CLOSED: AccountConfig = { mode: 'supabase', signupOpen: false, passwordMinLength: 10 };
const me = (patch: Partial<AccountMe> = {}): AccountMe => ({ authenticated: true, email: 'elian.marchetti@exemple.test', displayName: 'Élian Marchetti', status: 'active', owner: false, appAccess: true, mode: 'supabase', ...patch });
const plan = (patch: Partial<ClientEntitlements> = {}): ClientEntitlements => ({
  plan: 'pro', label: 'Pro', features: {}, data: { seasons: null, competitions: null },
  quotas: [
    { id: 'ai.requests', label: 'Analyses IA', period: 'day', limit: 20, used: 3, remaining: 17, resetsAt: '2026-12-04T23:00:00.000Z' },
    { id: 'ai.requests', label: 'Analyses IA', period: 'month', limit: 200, used: 41, remaining: 159, resetsAt: '2026-12-31T23:00:00.000Z' },
  ],
  upgrade: { eligible: false, plan: null, label: null }, pending: [], ...patch,
} as ClientEntitlements);
const FREE = plan({ plan: 'free', label: 'Free', data: { seasons: 1, competitions: ['A', 'B', 'C', 'D', 'E'] }, quotas: [], upgrade: { eligible: true, plan: 'pro', label: 'Pro' } });
const billing = (patch: Record<string, unknown> = {}) => parseBillingStatus({
  enabled: true, mode: 'test', available: true, subscription: null, canCheckout: true, canManage: false,
  offer: { plan: 'pro', label: 'Pro', price: { amount: 4900, currency: 'eur', interval: 'month', intervalCount: 1 } }, ...patch,
}) as BillingStatus;
const subscription = (patch: Record<string, unknown> = {}) => ({
  status: 'active', statusLabel: 'Actif', plan: 'pro', planLabel: 'Pro', access: true, accessUntil: '2027-01-03T12:00:00.000Z',
  currentPeriodEnd: '2027-01-02T12:00:00.000Z', cancelAtPeriodEnd: false, cancelAt: null, ...patch,
});

describe('identité Tessera des pages publiques', () => {
  const pages: [string, React.ReactElement][] = [
    ['connexion historique', <LoginPage />], ['connexion', <AccountLogin config={OPEN} />], ['inscription', <AccountRegister config={OPEN} />],
    ['inscription fermée', <AccountRegister config={CLOSED} />], ['vérification', <AccountVerify />], ['mot de passe oublié', <AccountForgot />],
    ['nouveau mot de passe', <AccountResetPassword config={OPEN} me={me()} />], ['compte', <AccountProfileView me={me()} plan={plan()} timeZone={PARIS} />],
    ['compte en chargement', <AccountProfile />],
  ];

  it.each(pages)('%s : logo Tessera nommé, un seul titre de page, plus aucune mention de l\'ancien nom', (_name, page) => {
    const html = render(page);
    expect(html).toContain('data-logo="horizontal"');
    expect(html).toMatch(/<svg[^>]*role="img"[^>]*aria-label="Tessera"/);
    expect(html).toContain('Football intelligence');
    expect(count(html, '<h1')).toBe(1);
    expect(html).toMatch(/<h1[^>]*class="[^"]*font-serif/);
    expect(html).not.toMatch(/scoutvision/i);
    // Texte de 12 px au moins : ni la taille 2xs (10 px) ni une taille écrite sous 12 px
    expect(html).not.toContain('text-2xs');
    expect(html).not.toMatch(/text-\[(9|10|11)px\]/);
    expect(html).not.toContain('sv-label');
  });

  it('titre de l\'onglet et icône de la page de connexion', () => {
    const page = readFileSync('login.html', 'utf8');
    expect(page).toContain('<title>Connexion · Tessera</title>');
    expect(page).not.toMatch(/scoutvision/i);
    // L'icône servie est celle de la marque (générée par brand:build), pas une copie
    expect(readFileSync('public/logo.svg', 'utf8')).toBe(readFileSync('brand/assets/favicon/favicon.svg', 'utf8'));
  });

  it('une page par chemin connu, rien ailleurs', () => {
    expect(accountPageFor('/compte')).toBe(AccountProfile);
    expect(accountPageFor('/compte/')).toBe(AccountProfile);
    expect(accountPageFor('/compte/connexion')).toBe(AccountLogin);
    expect(accountPageFor('/compte/inscription')).toBe(AccountRegister);
    expect(accountPageFor('/compte/verification')).toBe(AccountVerify);
    expect(accountPageFor('/compte/mot-de-passe-oublie')).toBe(AccountForgot);
    expect(accountPageFor('/compte/nouveau-mot-de-passe')).toBe(AccountResetPassword);
    for (const other of ['/', '/login', '/compte/autre', '/compte/connexion/x']) expect(accountPageFor(other), other).toBeNull();
  });
});

describe('connexion', () => {
  it('connexion historique : identifiant et mot de passe nommés pour le gestionnaire de mots de passe, bouton d\'envoi', () => {
    const html = render(<LoginPage />);
    expect(html).toMatch(/<input[^>]*name="username"/);
    expect(html).toMatch(/<input[^>]*autoComplete="username"|<input[^>]*autocomplete="username"/);
    expect(html).toMatch(/<input[^>]*type="password"[^>]*autoComplete="current-password"[^>]*name="password"|<input[^>]*name="password"/);
    expect(count(html, '<label for=')).toBe(2);
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Se connecter<\/button>/);
    expect(text(html)).toContain('Connexion Accès privé.');
    // Ni inscription, ni mot de passe oublié, ni connexion tierce sur l'accès historique
    expect(html).not.toContain('href="/compte');
  });

  it('connexion par e-mail : champs libellés, lien de récupération, inscription proposée seulement si elle est ouverte', () => {
    const open = render(<AccountLogin config={OPEN} />);
    expect(open).toMatch(/<input[^>]*type="email"[^>]*name="email"/);
    expect(open).toMatch(/<input[^>]*name="password"/);
    expect(count(open, '<label for=')).toBe(2);
    expect(open).toContain('href="/compte/mot-de-passe-oublie"');
    expect(open).toContain('href="/compte/inscription"');
    expect(open).not.toContain('role="alert"');
    expect(open).not.toContain('aria-invalid');
    const closed = render(<AccountLogin config={CLOSED} />);
    expect(closed).not.toContain('/compte/inscription');
    // Configuration pas encore lue : l'inscription n'est pas proposée
    expect(render(<AccountLogin />)).not.toContain('/compte/inscription');
    // Aucune connexion tierce
    expect(text(open)).not.toMatch(/google|github|apple|microsoft/i);
  });

  it('lien de l\'e-mail refusé ou adresse confirmée : message en tête du formulaire', () => {
    expect(text(render(<AccountLogin search="?lien=invalide" config={CLOSED} />))).toContain('Ce lien n\'est plus valide (déjà utilisé ou expiré). Demandez-en un nouveau.');
    expect(text(render(<AccountLogin search="?lien=utilise" config={CLOSED} />))).toContain('Ce lien a déjà été utilisé ou a expiré. Si vous venez de confirmer votre adresse, connectez-vous.');
    const down = render(<AccountLogin search="?lien=indisponible" config={CLOSED} />);
    expect(text(down)).toContain('Le service de connexion est indisponible pour le moment. Réessayez dans un instant.');
    expect(down).toContain('role="alert"');
    const confirmed = render(<AccountLogin search="?confirme=1" config={CLOSED} />);
    expect(text(confirmed)).toContain('Adresse e-mail confirmée : connectez-vous.');
    expect(confirmed).toContain('role="status"');
    expect(confirmed).not.toContain('role="alert"');
    // Un motif inconnu n'affiche rien ; un lien refusé prime sur la confirmation
    expect(render(<AccountLogin search="?lien=autre" config={CLOSED} />)).not.toContain('data-notice');
    expect(text(render(<AccountLogin search="?lien=invalide&confirme=1" config={CLOSED} />))).not.toContain('Adresse e-mail confirmée');
  });
});

describe('inscription, vérification, mot de passe', () => {
  it('inscriptions fermées : message, aucun formulaire', () => {
    const html = render(<AccountRegister config={CLOSED} />);
    expect(text(html)).toContain('Les inscriptions sont fermées pour le moment.');
    expect(html).not.toContain('<form');
    expect(html).not.toContain('<input');
    expect(html).toContain('href="/compte/connexion"');
  });

  it('inscriptions ouvertes : quatre champs libellés, longueur minimale remise par le serveur, aide reliée au champ', () => {
    const html = render(<AccountRegister config={OPEN} />);
    expect(count(html, '<label for=')).toBe(4);
    expect(text(html)).toContain('12 caractères au minimum, lettres et chiffres ou symboles.');
    expect(count(html, /autoComplete="new-password"|autocomplete="new-password"/)).toBe(2);
    expect(html).toMatch(/<input[^>]*aria-describedby="[^"]*-password-aide"/);
    expect(text(html)).toContain('L\'accès aux données est ouvert après validation du compte.');
  });

  it('adresse à confirmer : consigne, puis confirmation de création après une inscription', () => {
    expect(text(render(<AccountVerify />))).toContain('Ouvrez le lien de confirmation envoyé à votre adresse e-mail, puis connectez-vous. Le lien n\'est valable qu\'une fois.');
    expect(text(render(<AccountVerify />))).not.toContain('Compte créé.');
    const sent = render(<AccountVerify search="?envoye=1" />);
    expect(text(sent)).toContain('Compte créé. Ouvrez le lien de confirmation');
    expect(sent).toContain('data-notice="success"');
  });

  it('mot de passe oublié : consigne ; lien expiré signalé comme une erreur', () => {
    const html = render(<AccountForgot />);
    expect(text(html)).toContain('vous recevrez un lien pour choisir un nouveau mot de passe');
    expect(html).not.toContain('role="alert"');
    const expired = render(<AccountForgot search="?lien=expire" />);
    expect(expired).toContain('role="alert"');
    expect(text(expired)).toContain('Ce lien de réinitialisation a expiré ou a déjà été utilisé');
  });

  it('nouveau mot de passe : vérification, lien expiré, formulaire, confirmation', () => {
    const loading = render(<AccountResetPassword />);
    expect(loading).toContain('aria-label="Vérification de la session"');
    expect(loading).not.toContain('<form');

    const expired = render(<AccountResetPassword me={{ authenticated: false }} />);
    expect(text(expired)).toContain('Lien expiré ou déjà utilisé.');
    expect(expired).toContain('href="/compte/mot-de-passe-oublie"');
    expect(expired).not.toContain('<form');

    const form = render(<AccountResetPassword config={OPEN} me={me()} />);
    expect(text(form)).toContain('Compte : elian.marchetti@exemple.test');
    expect(count(form, '<label for=')).toBe(2);
    expect(text(form)).toContain('12 caractères au minimum');

    const done = render(<AccountResetPassword me={me()} done={{ othersRevoked: true }} />);
    expect(text(done)).toContain('Mot de passe modifié. Les autres sessions ont été déconnectées.');
    expect(done).not.toContain('<form');
    const partial = render(<AccountResetPassword me={me()} done={{ othersRevoked: false }} />);
    expect(text(partial)).toContain('La déconnexion des autres appareils n\'a pas pu être confirmée');
  });
});

describe('page du compte', () => {
  const page = (m: AccountMe, p: ClientEntitlements | null, extra: Partial<React.ComponentProps<typeof AccountProfileView>> = {}) => render(<AccountProfileView me={m} plan={p} timeZone={PARIS} {...extra} />);

  it('compte Pro actif : profil, statut, offre, quotas du jour et du mois avec leur remise à zéro, sécurité', () => {
    const html = page(me(), plan());
    const t = text(html);
    expect(t).toContain('Adresse e-mail elian.marchetti@exemple.test');
    expect(html).toContain('data-status="positive"');
    expect(t).toContain('Statut Actif');
    expect(t).not.toContain('Propriétaire');
    expect(t).toContain('Offre Pro');
    expect(t).toContain('Analyses IA Aujourd\'hui 17 sur 20 restantes Remise à zéro le 5 décembre 2026 à 00:00.');
    expect(t).toContain('Ce mois-ci 159 sur 200 restantes Remise à zéro le 1 janvier 2027 à 00:00.');
    expect(count(html, 'role="meter"')).toBe(2);
    expect(html).toContain('aria-label="Analyses IA, aujourd&#x27;hui"');
    expect(html).toContain('aria-label="Analyses IA, ce mois-ci"');
    // Nom affiché prérempli, modifiable
    expect(html).toMatch(/<input[^>]*autoComplete="name"|<input[^>]*autocomplete="name"/);
    expect(html).toContain('href="/compte/mot-de-passe-oublie"');
    expect(t).toContain('Se déconnecter Se déconnecter de tous les appareils');
    expect(html).toMatch(/<a href="\/"[^>]*>Ouvrir l&#x27;application<\/a>/);
    // Ordre des titres : un titre de page, puis les sections
    expect([...html.matchAll(/<h([1-3])[^>]*>([^<]*)</g)].map(m => `${m[1]}:${m[2]}`)).toEqual(['1:Mon compte', '2:Profil', '2:Offre', '3:Analyses IA', '2:Sécurité']);
  });

  it('quota épuisé : dit en toutes lettres, pas seulement par la couleur', () => {
    const spent = plan({ quotas: [{ id: 'ai.requests', label: 'Analyses IA', period: 'day', limit: 20, used: 20, remaining: 0, resetsAt: '2026-12-04T23:00:00.000Z' }] });
    expect(text(page(me(), spent))).toContain('Aujourd\'hui 0 sur 20 restantes Limite atteinte. Remise à zéro le 5 décembre 2026 à 00:00.');
  });

  it('compte Free : périmètre des données, aucun quota affiché (l\'offre n\'en comporte pas)', () => {
    const html = page(me(), FREE);
    const t = text(html);
    expect(t).toContain('Offre Free');
    expect(t).toContain('Données saison en cours, 5 compétitions');
    expect(html).not.toContain('role="meter"');
    expect(t).not.toContain('Analyses IA');
  });

  it('propriétaire : badge propre, ni offre ni quota (le propriétaire n\'est pas une offre)', () => {
    const owner = plan({ plan: 'owner', label: 'Propriétaire', quotas: [] });
    const html = page(me({ owner: true }), owner);
    const t = text(html);
    expect(t).toContain('Statut Actif Propriétaire');
    expect(html).not.toContain('>Offre<');
    expect(html).not.toContain('role="meter"');
    expect(html).toContain('Ouvrir l&#x27;application');
  });

  it('compte en attente : statut, explication, pas d\'accès à l\'application ni d\'offre', () => {
    const html = page(me({ status: 'pending', appAccess: false }), null);
    const t = text(html);
    expect(html).toContain('data-status="pending"');
    expect(t).toContain('Statut En attente d\'activation');
    expect(t).toContain('L\'accès aux données football est ouvert après validation par l\'équipe.');
    expect(html).not.toContain('Ouvrir l&#x27;application');
    expect(html).not.toContain('>Offre<');
  });

  it('compte suspendu : statut négatif et message d\'erreur, pas d\'accès à l\'application', () => {
    const html = page(me({ status: 'suspended', appAccess: false }), null);
    expect(html).toContain('data-status="negative"');
    expect(html).toContain('role="alert"');
    expect(text(html)).toContain('Ce compte est suspendu : l\'accès à l\'application est fermé.');
    expect(html).not.toContain('Ouvrir l&#x27;application');
  });

  it('adresse non confirmée, phase d\'essai, adresse tout juste confirmée', () => {
    expect(text(page(me({ status: 'unverified', appAccess: false }), null))).toContain('Statut Adresse e-mail non confirmée');
    const trial = page(me({ mode: 'supabase_test', appAccess: false }), null);
    expect(text(trial)).toContain('Comptes en phase d\'essai : l\'application reste accessible par la connexion habituelle.');
    expect(trial).not.toContain('Ouvrir l&#x27;application');
    expect(text(page(me(), plan(), { confirmed: true }))).toContain('Adresse e-mail confirmée.');
  });

  it('statut absent de la réponse : affiché comme en attente', () => {
    expect(text(page(me({ status: undefined }), null))).toContain('Statut En attente d\'activation');
  });

  it('déconnexion en cours : le bouton reste focalisable et l\'annonce, l\'autre est désactivé', () => {
    const html = page(me(), plan(), { busy: 'global' });
    expect(html).toMatch(/<button[^>]*aria-busy="true"[^>]*>.*?Déconnexion…<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Se déconnecter<\/button>/);
  });

  it('la page n\'affiche que le compte reçu : aucune donnée d\'un autre compte, aucun identifiant technique', () => {
    const other = page(me({ email: 'noe.valcourt@exemple.test', displayName: 'Noé Valcourt' }), FREE);
    expect(other).toContain('noe.valcourt@exemple.test');
    expect(other).not.toContain('elian.marchetti');
    expect(other).not.toContain('Élian');
    expect(other).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
  });
});

describe('abonnement', () => {
  const view = (status: BillingStatus | null, p: ClientEntitlements | null = FREE, extra: Partial<React.ComponentProps<typeof BillingView>> = {}) => render(<BillingView status={status} plan={p} timeZone="UTC" {...extra} />);

  it('facturation désactivée : la souscription n\'est pas ouverte, aucun bouton ; rien pour une offre sans évolution', () => {
    const html = view(null);
    expect(text(html)).toBe('Abonnement L\'offre Pro n\'est pas encore ouverte à la souscription.');
    expect(html).not.toContain('<button');
    expect(view(null, plan())).toBe('');
    expect(view(null, plan({ plan: 'owner', label: 'Propriétaire', upgrade: { eligible: true, plan: 'pro', label: 'Pro' } }))).toBe('');
    expect(view(null, null)).toBe('');
  });

  it('service de paiement indisponible : même message, aucun bouton', () => {
    const html = view(billing({ available: false, canCheckout: false }));
    expect(text(html)).toBe('Abonnement L\'offre Pro n\'est pas encore ouverte à la souscription.');
    expect(html).not.toContain('<button');
  });

  it('compte Free : souscription au prix remis par le serveur, mention du mode essai, pas de badge', () => {
    const html = view(billing());
    expect(text(html)).toContain('Mode essai : aucun paiement réel n\'est encaissé.');
    expect(html).toMatch(/<button[^>]*data-variant="primary"[^>]*>Passer à l&#x27;offre Pro \(49[\s  ]€ par mois\)<\/button>/);
    expect(html).not.toContain('data-status');
    expect(html).not.toContain('Gérer');
  });

  it('abonnement actif : badge positif au libellé du serveur, échéance, gestion', () => {
    const html = view(billing({ canCheckout: false, canManage: true, subscription: subscription() }), plan());
    expect(html).toMatch(/data-status="positive"[^>]*><svg[\s\S]*?<\/svg>Actif</);
    const t = text(html);
    expect(t).toContain('Abonnement Actif Offre Pro Prochaine échéance 2 janvier 2027');
    expect(t).toContain('Mode essai : aucun paiement réel n\'est encaissé.');
    expect(html).toMatch(/<button[^>]*>Gérer l&#x27;abonnement<\/button>/);
    expect(html).not.toContain('Passer à');
  });

  it('résiliation programmée : badge d\'attention, date de fin et message', () => {
    const html = view(billing({ canCheckout: false, canManage: true, subscription: subscription({ cancelAtPeriodEnd: true, cancelAt: '2027-01-02T12:00:00.000Z' }) }), plan());
    expect(html).toMatch(/data-status="warning"[^>]*><svg[\s\S]*?<\/svg>Actif, résiliation programmée</);
    const t = text(html);
    expect(t).toContain('Fin de l\'abonnement 2 janvier 2027');
    expect(t).toContain('Résiliation programmée : l\'offre Pro reste ouverte jusqu\'au 2 janvier 2027.');
  });

  it('abonnement résilié : badge neutre, souscription de nouveau proposée', () => {
    const html = view(billing({ canCheckout: true, subscription: subscription({ status: 'canceled', statusLabel: 'Résilié', access: false, accessUntil: null }) }));
    expect(html).toMatch(/data-status="neutral"[^>]*><svg[\s\S]*?<\/svg>Résilié</);
    expect(html).toContain('Passer à l&#x27;offre Pro');
  });

  it('paiement en retard : attention tant que l\'offre reste ouverte, négatif une fois fermée', () => {
    const open = view(billing({ canCheckout: false, canManage: true, subscription: subscription({ status: 'past_due', statusLabel: 'Paiement en retard' }) }), plan());
    expect(open).toContain('data-status="warning"');
    expect(open).toContain('role="alert"');
    expect(text(open)).toContain('Le dernier paiement a échoué. Mettez à jour votre moyen de paiement : l\'offre Pro reste ouverte jusqu\'au 3 janvier 2027.');
    const closed = view(billing({ canCheckout: false, canManage: true, subscription: subscription({ status: 'past_due', statusLabel: 'Paiement en retard', access: false, accessUntil: null }) }));
    expect(closed).toContain('data-status="negative"');
    expect(text(closed)).toContain('l\'offre Pro est fermée');
  });

  it('impayé, souscription à finaliser, en pause, état en cours de vérification', () => {
    const state = (patch: Record<string, unknown>) => view(billing({ canCheckout: false, canManage: true, subscription: subscription(patch) }));
    expect(state({ status: 'unpaid', statusLabel: 'Impayé', access: false })).toContain('data-status="negative"');
    const incomplete = state({ status: 'incomplete', statusLabel: 'Paiement à finaliser', access: false });
    expect(incomplete).toContain('data-status="pending"');
    expect(text(incomplete)).toContain('Le paiement de la souscription n\'est pas finalisé : l\'offre n\'est pas encore ouverte.');
    expect(state({ status: 'paused', statusLabel: 'En pause', access: false })).toContain('data-status="pending"');
    // Abonnement « actif » chez Stripe mais accès non confirmé par le serveur : jamais un badge positif
    const unverified = state({ access: false });
    expect(unverified).toContain('data-status="pending"');
    expect(unverified).not.toContain('data-status="positive"');
  });

  it('retour de paiement : le signal ne vaut pas confirmation ; seule la réponse du serveur ouvre l\'offre', () => {
    const free = billing();
    expect(text(view(free, FREE, { returned: 'confirming' }))).toContain('Paiement en cours de confirmation…');
    const waiting = view(free, FREE, { returned: 'waiting' });
    expect(text(waiting)).toContain('Le paiement n\'est pas encore confirmé.');
    expect(waiting).not.toContain('data-status="positive"');
    expect(text(view(free, FREE, { returned: 'cancelled' }))).toContain('Souscription abandonnée : votre offre n\'a pas changé.');
    const confirmed = view(billing({ canCheckout: false, canManage: true, subscription: subscription() }), plan(), { returned: 'confirmed' });
    expect(text(confirmed)).toContain('Abonnement confirmé : l\'offre Pro est ouverte.');
  });

  it('propriétaire avec un abonnement : la gestion reste proposée', () => {
    const html = view(billing({ canCheckout: false, canManage: true, subscription: subscription() }), plan({ plan: 'owner', label: 'Propriétaire' }));
    expect(html).toContain('Gérer l&#x27;abonnement');
  });

  it('ouverture du paiement en cours : annoncée, l\'autre action désactivée ; erreur du service affichée', () => {
    const both = billing({ canCheckout: true, canManage: true, subscription: subscription({ status: 'canceled', statusLabel: 'Résilié', access: false }) });
    const busy = view(both, FREE, { busy: 'checkout' });
    expect(busy).toMatch(/<button[^>]*aria-busy="true"[^>]*>[\s\S]*?Ouverture du paiement…<\/button>/);
    expect(busy).toMatch(/<button[^>]*disabled=""[^>]*>Gérer l&#x27;abonnement<\/button>/);
    expect(text(busy)).toContain('Ouverture du paiement…');
    const failed = view(both, FREE, { error: 'Le service de paiement est momentanément indisponible. Réessayez dans un instant.' });
    expect(failed).toContain('role="alert"');
  });
});
