/**
 * ScoutVision - Recrutement : contraintes dures (filtres) et préférences (ordre de la liste)
 *
 * Contraintes actives (phase 5C.5B) : les contraintes qui s'écartent du réglage de départ sont rappelées en
 * puces retirables sous les champs (`activeConstraints`, composant `ActiveFilters` de la Base joueurs). Retirer
 * une puce remet le champ à sa valeur de départ : c'est le même changement de filtre qu'à la main, la recherche
 * (`searchCandidates`) n'est pas touchée.
 *
 * Phase 5C.5B.1 : l'âge se règle sur une tranche à deux poignées (AgeRange : le minimum ne peut plus dépasser le
 * maximum, la recherche part à la fin du geste), les aides s'ouvrent au clic (HelpTip, accessibles au toucher).
 * Les filtres, leurs bornes et leur ordre d'application sont ceux d'avant.
 */

import React from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { LeagueScope, SearchFilters, AGE_RANGE } from '../../utils/recruitment';
import { formatEuro } from '../../utils/format';
import { HelpTip } from '../ui/Popover';
import AgeRange from './AgeRange';
import { CandidateOrder, ORDER_DIRECTION } from './candidateColumns';
import { ActiveFilter, ActiveFilters } from '../players/ActiveFilters';

export type SortKey = 'next' | 'efficient' | 'age' | 'value';

const SORTS: { key: SortKey; label: string; market?: boolean }[] = [
  { key: 'next', label: 'Projection chez nous' },
  { key: 'age', label: 'Âge' },
  { key: 'value', label: 'Valeur Transfermarkt', market: true },
  { key: 'efficient', label: 'Efficients valeur-performance d\'abord', market: true },
];

const LEAGUE_SCOPES: { key: LeagueScope; label: string; model?: boolean }[] = [
  { key: 'all', label: 'Tous les championnats' },
  { key: 'other', label: 'Autres championnats' },
  { key: 'same', label: 'Notre championnat' },
  { key: 'lower', label: 'Championnats de niveau inférieur', model: true },
];

export const MINUTES_OPTIONS = [0, 450, 900, 1350, 1800, 2400];

export const SORT_LABELS: Record<SortKey, string> = {
  next: 'projection chez nous, de la plus haute à la plus basse',
  age: 'âge, du plus jeune au plus âgé',
  value: 'valeur Transfermarkt, de la plus basse à la plus haute',
  efficient: 'efficients valeur-performance d\'abord, puis projection',
};

/**
 * Contraintes qui s'écartent du réglage de départ (`defaults`), une puce chacune ; `patch` remet le champ à
 * sa valeur de départ. Budget et contrat ne comptent que si la saison porte ces données.
 */
export function activeConstraints(
  filters: SearchFilters, defaults: SearchFilters, has: { value: boolean; contract: boolean },
): { id: string; label: string; removeLabel: string; patch: Partial<SearchFilters> }[] {
  const out: { id: string; label: string; removeLabel: string; patch: Partial<SearchFilters> }[] = [];
  if (filters.minAge !== defaults.minAge || filters.maxAge !== defaults.maxAge) {
    out.push({ id: 'age', label: `Âge ${filters.minAge}–${filters.maxAge} ans`, removeLabel: 'Retirer la contrainte d\'âge', patch: { minAge: defaults.minAge, maxAge: defaults.maxAge } });
  }
  if (filters.minMinutes !== defaults.minMinutes) {
    out.push({
      id: 'minutes', label: filters.minMinutes > 0 ? `Minutes ≥ ${filters.minMinutes.toLocaleString('fr-FR')}` : 'Sans minimum de minutes',
      removeLabel: 'Revenir au minimum de minutes de départ', patch: { minMinutes: defaults.minMinutes },
    });
  }
  if (filters.leagues !== defaults.leagues) {
    out.push({ id: 'leagues', label: LEAGUE_SCOPES.find(s => s.key === filters.leagues)?.label ?? filters.leagues, removeLabel: 'Retirer la contrainte de championnats', patch: { leagues: defaults.leagues } });
  }
  if (has.value && filters.maxValue !== undefined) {
    out.push({
      id: 'budget', label: `Budget ≤ ${formatEuro(filters.maxValue)}${filters.includeUnknownValue ? ', valeurs inconnues gardées' : ''}`,
      removeLabel: 'Retirer le budget maximum', patch: { maxValue: undefined, includeUnknownValue: defaults.includeUnknownValue },
    });
  }
  if (has.contract && filters.contractWithinMonths !== undefined) {
    out.push({ id: 'contract', label: `Contrat : fin ≤ ${filters.contractWithinMonths} mois`, removeLabel: 'Retirer la contrainte de contrat', patch: { contractWithinMonths: undefined } });
  }
  return out;
}

/**
 * En-tête de colonne cliqué : la préférence qu'il règle. Jamais un ordre nouveau : `projection`, `age` et `value`
 * sont trois choix de la liste « Ordre », `complement` coche la préférence de complémentarité (même état qu'à la main).
 */
export const orderPatch = (order: CandidateOrder): { sort?: SortKey; preferComplement: boolean } => (order === 'complement'
  ? { preferComplement: true }
  : { sort: order === 'projection' ? 'next' : order, preferComplement: false });

/** Colonne qui porte l'ordre affiché, et son sens ; « efficients d'abord » n'a pas de colonne */
export const orderColumn = (sort: SortKey, byComplement: boolean): { column: CandidateOrder; direction: 'ascending' | 'descending' } | null => {
  const column: CandidateOrder | null = byComplement ? 'complement' : sort === 'next' ? 'projection' : sort === 'age' ? 'age' : sort === 'value' ? 'value' : null;
  return column ? { column, direction: ORDER_DIRECTION[column] } : null;
};

/** Retour au réglage de départ : le même changement que « Tout effacer » sous les champs */
export const resetConstraints = (defaults: SearchFilters): Partial<SearchFilters> => ({ ...defaults, maxValue: undefined, contractWithinMonths: undefined });

export interface SearchControlsProps {
  filters: SearchFilters;
  /** Réglage de départ de l'équipe (seuil de minutes abaissé en saison en cours) : référence des contraintes actives */
  defaults: SearchFilters;
  onFilters: (patch: Partial<SearchFilters>) => void;
  sort: SortKey;
  onSort: (sort: SortKey) => void;
  preferComplement: boolean;
  onPreferComplement: (on: boolean) => void;
  partnerName?: string;
  hasComplements: boolean;
  hasValue: boolean;               // valeurs Transfermarkt pour la saison
  hasContract: boolean;            // contrats pour la saison
  hasTransferModel: boolean;
  /** Valeur et contrat hors de l'offre du compte : phrase d'indisponibilité à la place de « saison passée » */
  marketLocked?: string;
}

const label = 'sv-label';
const control = 'block mt-1 normal-case tracking-normal font-normal';

const SearchControls: React.FC<SearchControlsProps> = ({
  filters, defaults, onFilters, sort, onSort, preferComplement, onPreferComplement, partnerName, hasComplements, hasValue, hasContract, hasTransferModel, marketLocked,
}) => {
  const fullAge = filters.minAge <= AGE_RANGE[0] && filters.maxAge >= AGE_RANGE[1];
  const active: ActiveFilter[] = activeConstraints(filters, defaults, { value: hasValue, contract: hasContract })
    .map(c => ({ id: c.id, label: c.label, removeLabel: c.removeLabel, onRemove: () => onFilters(c.patch) }));
  return (
    <section className="sv-panel px-4 py-3 space-y-3" aria-label="Contraintes et préférences">
      <div>
        <div className="flex items-center gap-1.5 mb-1.5">
          <SlidersHorizontal className="w-3.5 h-3.5 text-ink-3" aria-hidden />
          <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-ink">Contraintes</h3>
          <HelpTip label="contraintes" align="start" text="Filtres éliminatoires, appliqués dans l'ordre de l'entonnoir : poste, minutes, âge, championnats, budget, contrat. Un joueur sans donnée (âge, valeur, contrat) est compté à part." />
        </div>
        <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
          <AgeRange min={AGE_RANGE[0]} max={AGE_RANGE[1]} value={[filters.minAge, filters.maxAge]}
            onCommit={([minAge, maxAge]) => onFilters({ minAge, maxAge })} />
          <label className={label}>
            Minutes min.
            <select name="minMinutes" value={filters.minMinutes} onChange={e => onFilters({ minMinutes: Number(e.target.value) })}
              className={`sv-select sv-select-sm ${control}`}>
              {MINUTES_OPTIONS.map(m => <option key={m} value={m}>{m.toLocaleString('fr-FR')}</option>)}
            </select>
          </label>
          <label className={`${label} min-w-0 max-w-full`}>
            Championnats
            <select name="leagues" value={filters.leagues} onChange={e => onFilters({ leagues: e.target.value as LeagueScope })}
              className={`sv-select sv-select-sm ${control} max-w-full`}>
              {LEAGUE_SCOPES.filter(s => !s.model || hasTransferModel).map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </label>
          {hasValue && (
            <label className={label}>
              Budget max (M€)
              <input type="number" min={0} step={0.5} placeholder="sans limite" name="maxValue"
                value={filters.maxValue === undefined ? '' : filters.maxValue / 1e6}
                onChange={e => onFilters({ maxValue: e.target.value === '' ? undefined : Math.max(0, Number(e.target.value)) * 1e6 })}
                className={`sv-input sv-input-sm !w-28 ${control}`} />
            </label>
          )}
          {hasValue && filters.maxValue !== undefined && (
            <label className="flex items-center gap-1.5 text-xs text-ink-2 pb-1.5">
              <input type="checkbox" checked={filters.includeUnknownValue} onChange={e => onFilters({ includeUnknownValue: e.target.checked })} />
              garder les valeurs inconnues
            </label>
          )}
          {hasContract && (
            <label className={label}>
              Contrat
              <select name="contract" value={filters.contractWithinMonths ?? ''}
                onChange={e => onFilters({ contractWithinMonths: e.target.value === '' ? undefined : Number(e.target.value) })}
                className={`sv-select sv-select-sm ${control}`}>
                <option value="">Toutes échéances</option>
                <option value={6}>Fin ≤ 6 mois</option>
                <option value={12}>Fin ≤ 12 mois</option>
                <option value={24}>Fin ≤ 24 mois</option>
              </select>
            </label>
          )}
        </div>
        <ActiveFilters filters={active} onReset={() => onFilters(resetConstraints(defaults))} className="mt-2.5" />
        {(!fullAge || !hasValue) && (
          <p className="text-xs text-ink-3 mt-1.5">
            {!fullAge && 'Tranche d\'âge restreinte : joueur sans âge connu écarté. '}
            {!hasValue && (marketLocked ?? 'Saison passée : ni budget ni contrat (le relevé Transfermarkt ne décrit que la saison en cours).')}
          </p>
        )}
      </div>

      <div className="pt-3 border-t border-line">
        <div className="flex items-center gap-1.5 mb-1.5">
          <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-ink">Préférences</h3>
          <HelpTip label="préférences" align="start" text="Les préférences changent seulement l'ordre de la liste : la sélection reste les meilleures projections sportives, et aucune projection n'est modifiée. La complémentarité est indicative : elle n'entre pas dans la projection sportive et n'est pas couverte par la validation historique du modèle de transfert." />
        </div>
        <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
          <label className={`${label} min-w-0 max-w-full`}>
            Ordre
            <select name="sort" value={sort} onChange={e => onSort(e.target.value as SortKey)} disabled={preferComplement}
              className={`sv-select sv-select-sm ${control} max-w-full disabled:opacity-50`}>
              {SORTS.filter(o => !o.market || hasValue).map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
            </select>
          </label>
          <label className={`flex items-center gap-2 text-xs pb-1.5 ${hasComplements ? 'text-ink-2 cursor-pointer' : 'text-ink-3'}`}>
            <input type="checkbox" name="preferComplement" checked={preferComplement && hasComplements} disabled={!hasComplements}
              onChange={e => onPreferComplement(e.target.checked)} />
            {hasComplements && partnerName
              ? <>Complémentarité indicative avec {partnerName} : ordonner par elle</>
              : <>Complémentarité indicative : pas de point faible marqué du partenaire de ligne</>}
          </label>
        </div>
      </div>
    </section>
  );
};

export default React.memo(SearchControls);
